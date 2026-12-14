from collections import defaultdict
from collections.abc import Iterable, Mapping, Sequence
from collections.abc import Set as AbstractSet
from dataclasses import dataclass, field, replace
from itertools import combinations, pairwise
from math import atan2, cos, degrees, hypot, log1p, radians
from operator import itemgetter

import networkx as nx
import numpy as np
from rapidfuzz.fuzz import token_ratio
from rapidfuzz.process import extract
from scipy.optimize import linear_sum_assignment
from sentry_sdk import trace
from sklearn.neighbors import BallTree

from compass import OPPOSITE_HEADING_ANGLE, angle_between, compass_degrees
from config import BUS_COLLECTION_SEARCH_AREA, STOP_AREA_SEARCH_AREA
from cython_lib.geoutils import haversine_distance, radians_tuple
from driving_side import DrivingSide
from models.element_id import ElementId, element_id
from models.fetch_relation import FetchRelationBusStop, FetchRelationBusStopCollection, PublicTransport
from models.stop_area import StopArea
from utils import extract_numbers, normalize_name

# what pairing a stop position with a platform its buses do not serve costs, so that it is
# never the cheaper choice; such a pair is undone once the assignment is made
_WRONG_DIRECTION = 1e9

# what the same costs when a stop area already holds the two of them: the mapper has said
# they go together, so the pair is kept, but any platform the buses do serve comes first
_WRONG_DIRECTION_IN_STOP_AREA = 1e6

# What a stop position not on a way the route uses is taken to be further away, in the
# comparison with the others. It only breaks a tie: a stop position that is not much
# nearer than one the route drives over loses to it, as on an island platform with a stop
# position on each carriageway; one that is clearly nearer still wins. The gap between the
# two on the BRT routes of Rio goes up to 4.3 m, at Tapebuias, and then to 12.1 m at Leila
# Diniz, which no tie-break this small could settle without costing others.
_OFF_ROUTE_PENALTY = 6  # meters

# What a platform that is not a node is taken to be further away, in the same way. A platform
# node is the stop's own marker, and a way or an area is only its outline, which can pass
# right beside a stop position that belongs to the node: of two platforms about as near as
# each other, the node gets it. A node some way off is no competitor, so the outline beside
# the stop position keeps it: at INTO the platform way is 5.6 m from the stop position and
# a platform node 138 m.
_OUTLINE_PLATFORM_PENALTY = 3  # meters

# how far off square to the road a platform can be and still be clearly on one side of
# it; one further ahead or behind the stop position than that says nothing either way
_SIDE_ANGLE = 60  # degrees


@dataclass(frozen=True, slots=True)
class _Hints:
    """What tells which platform a stop position serves."""

    # which way the buses at each one-way stop position travel, by its id
    headings: Mapping[ElementId, float]
    # the stop areas each stop is in, by "type/id"
    areas: Mapping[str, frozenset[int]]
    driving_side: DrivingSide | None
    # the nodes of the ways the route uses
    route_node_ids: AbstractSet[int] = frozenset()
    # the nodes of the ways that are one-way for buses
    oneway_node_ids: AbstractSet[int] = frozenset()
    # the outline of each platform mapped as a way, by "type/id"
    outlines: Mapping[str, Sequence[tuple[float, float]]] = field(default_factory=dict)


def _stop_areas_of(stop_areas: Iterable[StopArea]) -> dict[str, frozenset[int]]:
    """Which stop areas each stop is in, by "type/id"."""
    result: dict[str, set[int]] = defaultdict(set)

    for area in stop_areas:
        for member in area.members:
            result[member].add(area.id)

    return {member: frozenset(ids) for member, ids in result.items()}


def stop_position_headings(
    stops: Iterable[FetchRelationBusStop],
    roads: Iterable[dict],
    coordinates: Mapping[int, tuple[float, float]],
) -> dict[ElementId, float]:
    """
    Which way the buses halting at each one-way stop position travel, in degrees clockwise
    from north.

    Only for a stop position tagged direction=forward or backward, which is relative to
    the way it stands on, so `roads` are the ways as OSM has them rather than cut up. One
    standing where ways meet is left out, having no single way to be relative to.
    """
    wanted = {
        int(stop.id): stop.tags['direction']
        for stop in stops
        if stop.type == 'node'
        and stop.public_transport == PublicTransport.STOP_POSITION
        and stop.tags.get('direction') in ('forward', 'backward')
    }
    if not wanted:
        return {}

    found: dict[int, list[float]] = defaultdict(list)

    for road in roads:
        nodes = road['nodes']

        for i, node in enumerate(nodes):
            if node not in wanted:
                continue

            a = coordinates[nodes[max(i - 1, 0)]]
            b = coordinates[nodes[min(i + 1, len(nodes) - 1)]]
            if a == b:
                continue

            heading = degrees(atan2((b[1] - a[1]) * cos(radians(a[0])), b[0] - a[0]))
            if wanted[node] == 'backward':
                heading += 180
            found[node].append(heading % 360)

    return {element_id(node): headings[0] for node, headings in found.items() if len(headings) == 1}


# an unnamed stop position this close to a named platform is taken to be its
UNNAMED_STOP_POSITION_REACH = 25  # meters


def name_unnamed_stop_positions(stops: Sequence[FetchRelationBusStop]) -> list[FetchRelationBusStop]:
    """
    Give each unnamed stop position the name of the nearest named platform beside it.

    Stops are put together by name, and an unnamed one is dropped from a place that has
    named ones, so a stop position mapped without a name looked as though the platform
    had none - and the mapper was offered a second one a few metres along the road.
    """
    platforms = [s for s in stops if s.public_transport == PublicTransport.PLATFORM and s.placeName]
    if not platforms:
        return list(stops)

    tree = BallTree([radians_tuple(p.latLng) for p in platforms], metric='haversine')
    result = []

    for stop in stops:
        if stop.public_transport != PublicTransport.STOP_POSITION or stop.placeName:
            result.append(stop)
            continue

        distances, indices = tree.query([radians_tuple(stop.latLng)], k=1)
        if distances[0][0] * 6_371_000 > UNNAMED_STOP_POSITION_REACH:
            result.append(stop)
            continue

        platform = platforms[indices[0][0]]
        name = platform.placeName
        result.append(
            replace(
                stop,
                name=name,
                groupName=normalize_name(name, lower=True, special=True, number=True),
                placeName=name,
            )
        )

    return result


def _side_of_road(platform: FetchRelationBusStop, stop: FetchRelationBusStop, heading: float) -> DrivingSide | None:
    """Which side of the buses at a stop position a platform stands on, if it is clear."""
    lat, lon = stop.latLng
    north = platform.latLng[0] - lat
    east = (platform.latLng[1] - lon) * cos(radians(lat))
    if not north and not east:
        return None

    relative = (degrees(atan2(east, north)) - heading) % 360

    if angle_between(relative, 270) <= _SIDE_ANGLE:
        return 'left'
    if angle_between(relative, 90) <= _SIDE_ANGLE:
        return 'right'
    return None


def _serves(platform: FetchRelationBusStop, stop: FetchRelationBusStop, hints: _Hints) -> bool:
    """
    Whether the buses halting at a stop position can be the ones calling at a platform.

    Told first from the side of the road the platform stands on, as buses pull in on the
    side traffic keeps to. Only where that is unclear does the direction NaPTAN gives the
    platform decide, as it is often unchecked: at Bus Shelter on the B3263 the two sides'
    bearings are swapped, node/682267945 saying NE-bound on the SW-bound side, and going
    by them gave the NE-bound stop position to it and offered the platform the route
    really uses, node/14220097586, a second one on top of the first.

    Not on a one-way way, where nothing says which side of the lane the buses pull up to:
    a platform in the median between two carriageways is on the far side of both. There
    the NaPTAN direction is all there is to go by.
    """
    heading = hints.headings.get(stop.id)
    if heading is None:
        return True

    if (
        hints.driving_side is not None
        and not _is_on_oneway(stop, hints)
        and (side := _side_of_road(platform, stop, heading)) is not None
    ):
        return side == hints.driving_side

    bearing = compass_degrees(platform.tags.get('naptan:Bearing', ''))
    return bearing is None or angle_between(heading, bearing) <= OPPOSITE_HEADING_ANGLE


def _is_on_route(stop: FetchRelationBusStop, hints: _Hints) -> bool:
    """Whether a stop position is a node of a way the route uses."""
    return stop.type == 'node' and int(stop.id.split('_')[0]) in hints.route_node_ids


def _is_on_oneway(stop: FetchRelationBusStop, hints: _Hints) -> bool:
    """Whether a stop position is a node of a way that is one-way for buses."""
    return stop.type == 'node' and int(stop.id.split('_')[0]) in hints.oneway_node_ids


def _distance_to_outline(point: tuple[float, float], outline: Sequence[tuple[float, float]]) -> float:
    """
    How far a point is from the nearest point of a line, which can be anywhere along it
    and not only one of its corners, in meters.

    Flat meters around the point itself: a platform is metres long, and across it the
    ground is flat to well within what the places are mapped to.
    """
    lat, lon = point
    metres_per_degree = 111_111
    east_scale = metres_per_degree * cos(radians(lat))

    def local(corner: tuple[float, float]) -> tuple[float, float]:
        return (corner[1] - lon) * east_scale, (corner[0] - lat) * metres_per_degree

    nearest = float('inf')

    for (x1, y1), (x2, y2) in pairwise(local(corner) for corner in outline):
        dx, dy = x2 - x1, y2 - y1
        length_squared = dx * dx + dy * dy
        # how far along the segment the point's nearest is, 0 at its start and 1 at its end
        along = 0.0 if length_squared == 0 else max(0.0, min(1.0, -(x1 * dx + y1 * dy) / length_squared))
        nearest = min(nearest, hypot(x1 + along * dx, y1 + along * dy))

    return nearest


def _distance(platform: FetchRelationBusStop, stop: FetchRelationBusStop, hints: _Hints) -> float:
    """
    How far a stop position is from a platform: to its nearest point when its outline is
    known, to its middle when it is not (a node, or an area made of several ways).

    Measured to the middle, a long platform is further from the stop position at one of
    its ends than from one at its middle, which can be the one on the other carriageway:
    at Padre João Cribbin, a 55 m platform with a stop position at each end, 30.0 m to the
    one on the route and 21.8 m to the one that is not, for 7.8 m and 8.0 m to the outline.
    """
    outline = hints.outlines.get(platform.nice_id)

    if outline is None:
        return haversine_distance(platform.latLng, stop.latLng)

    return _distance_to_outline(stop.latLng, outline)


def _pairing_costs(
    platforms: Sequence[FetchRelationBusStop],
    stops: Sequence[FetchRelationBusStop],
    hints: _Hints,
) -> np.ndarray:
    """
    What pairing each platform with each stop position costs: the distance between them,
    taken as its logarithm. For a platform mapped as a way it is the distance to the
    nearest point along it, not to its middle.

    The pairs are chosen for the lowest total, and the total of distances is dominated by
    whichever pairs are furthest apart: at Cidade Alta, a platform 114 m from every stop
    position decided which of the two stop positions beside the next platform it was
    given, by a metre. A logarithm weighs a metre by how much of the distance it is, so the
    difference between 7.7 m and 7.9 m counts for more than the one between 113.9 m and 115 m.
    Every platform still ranks the stop positions by distance.

    When the ways the route uses are known, a stop position not on one of them counts as
    a little further away, to settle between stop positions about as near as each other.
    A platform mapped as a way or an area counts as a little further away from every stop
    position, to settle between platforms about as near as each other in favour of a node.

    A stop position whose buses go the other way from the platform's is ruled out, unless
    a stop area already holds the two of them. A stop position is tagged with the way the
    route that added it runs, and where a route turns around it can call on the far side
    of the road: Trelawney Avenue in Poughill has node/682268028, NW-bound and on the
    NW-bound side, in one stop area with node/14221288878, for buses heading SE. Keeping
    them apart offered to add a second stop position on top of the first.
    """
    costs = np.zeros((len(platforms), len(stops)))

    for i, platform in enumerate(platforms):
        platform_areas = hints.areas.get(platform.nice_id, frozenset())

        for j, stop in enumerate(stops):
            distance = _distance(platform, stop, hints)

            if _serves(platform, stop, hints):
                off_route = bool(hints.route_node_ids) and not _is_on_route(stop, hints)
                penalty = (_OFF_ROUTE_PENALTY if off_route else 0) + (
                    _OUTLINE_PLATFORM_PENALTY if platform.type != 'node' else 0
                )
                costs[i, j] = log1p(distance + penalty)
            elif platform_areas & hints.areas.get(stop.nice_id, frozenset()):
                costs[i, j] = _WRONG_DIRECTION_IN_STOP_AREA + distance
            else:
                costs[i, j] = _WRONG_DIRECTION

    return costs


@trace
def build_bus_stop_collections(
    bus_stops: Sequence[FetchRelationBusStop],
    headings: Mapping[ElementId, float] | None = None,
    stop_areas: Iterable[StopArea] = (),
    driving_side: DrivingSide | None = None,
    route_node_ids: AbstractSet[int] = frozenset(),
    oneway_node_ids: AbstractSet[int] = frozenset(),
    outlines: Mapping[str, Sequence[tuple[float, float]]] | None = None,
) -> list[FetchRelationBusStopCollection]:
    # 1. group by area
    # 2. group by name in area
    # 3. discard unnamed if in area with named
    # 4. for each named group, pick best platform and best stop
    if not bus_stops:
        return []

    hints = _Hints(
        headings or {},
        _stop_areas_of(stop_areas),
        driving_side,
        route_node_ids,
        oneway_node_ids,
        outlines or {},
    )
    search_latLng = BUS_COLLECTION_SEARCH_AREA / 111_111
    search_latLng_rad = radians(search_latLng)

    bus_stops_coordinates = tuple(radians_tuple(bus_stop.latLng) for bus_stop in bus_stops)
    bus_stops_tree = BallTree(bus_stops_coordinates, metric='haversine')

    G = nx.Graph()  # noqa: N806

    query_indices, _ = bus_stops_tree.query_radius(
        bus_stops_coordinates,
        r=search_latLng_rad,
        return_distance=True,
        sort_results=True,
    )

    # group by area
    for i in range(len(bus_stops)):
        G.add_edge(i, i)
    for query_group in query_indices:
        for i, j in combinations(query_group, 2):
            G.add_edge(i, j)

    collections: list[FetchRelationBusStopCollection] = []

    for component in nx.connected_components(G):
        # make area group from member indices
        area_group = tuple(bus_stops[member_index] for member_index in component)

        # group by name in area
        name_groups: dict[str, list[FetchRelationBusStop]] = defaultdict(list)

        for bus_stop in area_group:
            name_groups[bus_stop.groupName].append(bus_stop)

        # discard unnamed if in area with named
        if len(name_groups) > 1 and (unnamed := name_groups.get('')):
            unnamed = [s for s in unnamed if s.public_transport == PublicTransport.PLATFORM]  # never discard platforms
            if unnamed:
                name_groups[''] = unnamed
            else:
                name_groups.pop('')

        # expand short-name groups to long-name groups if possible
        if len(name_groups) > 1:
            expand_data = {
                expand_key: extract(expand_key, name_groups.keys(), scorer=token_ratio, score_cutoff=89)
                for expand_key in name_groups
            }

            expand_data = sorted(
                expand_data.items(),
                key=lambda t: (sum(map(itemgetter(1), t[1])), -len(t[0])),
                reverse=True,
            )
            # pprint(expand_data)

            for expand_key, target_data in expand_data:
                expand_key_n = extract_numbers(expand_key)
                expand_group = name_groups[expand_key]
                expand_group_public_transports = {bus_stop.public_transport for bus_stop in expand_group}
                targets = []

                for target_key, name_score, _ in target_data:
                    if target_key == expand_key:
                        continue

                    # expand non-numeric to numeric
                    #  or
                    # expand numeric to numeric when equal
                    if not expand_key_n.issubset(extract_numbers(target_key)):
                        continue

                    target_group = name_groups.get(target_key)

                    # skip if target_group was expanded/popped
                    if not target_group:
                        continue

                    target_group_public_transports = (bus_stop.public_transport for bus_stop in target_group)

                    # expand only if target doesn't share any public_transport types
                    if expand_group_public_transports.intersection(target_group_public_transports):
                        continue

                    # where the group stands now, so a stop moved into it does not decide
                    # where the next one goes
                    targets.append((target_key, name_score, target_group, tuple(s.latLng for s in target_group)))

                if not targets:
                    continue

                # Several groups can match the same short name: the two sides of a road
                # are each named for the stop standing on them, and the stop position
                # between them carries the bare name. Putting the whole group into every
                # one of them would tell both sides the bus halts in the same spot, and
                # would leave the far side looking as though it already had a stop
                # position of its own, so each stop goes to the nearest group instead.
                for bus_stop in expand_group:
                    target_key, name_score, target_group, _ = min(
                        targets,
                        key=lambda t, bus_stop=bus_stop: min(
                            haversine_distance(bus_stop.latLng, latLng) for latLng in t[3]
                        ),
                    )

                    print(
                        f'[COLL] [{name_score:5.1f}] Expanded {expand_key!r} to {target_key!r}, '
                        f'ID={bus_stop.nice_id!r}'
                    )
                    target_group.append(bus_stop)

                name_groups.pop(expand_key)

        # for each named group, pick best platform and best stop
        for name_key, name_group in name_groups.items():
            platforms: list[FetchRelationBusStop] = []
            stops: list[FetchRelationBusStop] = []

            for bus_stop in name_group:
                if bus_stop.public_transport == PublicTransport.PLATFORM:
                    platforms.append(bus_stop)
                elif bus_stop.public_transport == PublicTransport.STOP_POSITION:
                    stops.append(bus_stop)
                else:
                    raise NotImplementedError(f'Unknown public transport type: {bus_stop.public_transport}')

            # for deterministic results
            platforms.sort(key=lambda p: p.id)
            stops.sort(key=lambda s: s.id)

            platforms_explicit, platforms_implicit = _pick_best(platforms)
            stops_explicit, stops_implicit = _pick_best(stops)

            if platforms_explicit and stops_explicit:
                collection_name = next(s.name for s in name_group if s.groupName == name_key)
                print(
                    f'🚧 Warning: Invalid explicit platforms and stops for {collection_name!r}, '
                    f'ID={stops_explicit[0].nice_id!r}'
                )

            if platforms_explicit:
                collections.extend(_collect(platforms_explicit, stops, hints))
                continue

            if stops_explicit:
                collections.extend(_collect(platforms, stops_explicit, hints))
                continue

            if platforms_implicit and stops_implicit:
                collections.extend(_collect(platforms_implicit, stops, hints))
                continue

            if platforms_implicit:  # and not stops_implicit
                collections.extend(
                    FetchRelationBusStopCollection(platform=platform, stop=None)
                    for platform in platforms_implicit
                )
                continue

            if stops_implicit:  # and not platforms_implicit
                collections.extend(
                    FetchRelationBusStopCollection(platform=None, stop=stop) for stop in stops_implicit
                )
                continue

    return _pair_by_distance_within_places(assign_stop_area_groups(collections), hints)


def _collect(
    platforms: Sequence[FetchRelationBusStop],
    stops: Sequence[FetchRelationBusStop],
    hints: _Hints,
) -> list[FetchRelationBusStopCollection]:
    """
    Pair the platforms of one name group with its stop positions, keeping every one.

    Whichever side is in the majority has some left over once the pairs are made, and
    those go into collections of their own rather than being dropped. A stop position
    that fell out here was gone from the map, gone from the route on the next upload, and
    invisible to the place it belongs to — which then offered to create a second one on
    top of it. At the High Street terminus that would have put a new node 0.5 m from
    node/14177644556.
    """
    assigned = _assign(platforms, stops, hints)
    paired = {id(stop) for stop in assigned if stop is not None}

    result = [
        FetchRelationBusStopCollection(platform=platform, stop=stop)
        for platform, stop in zip(platforms, assigned, strict=True)
    ]
    result.extend(
        FetchRelationBusStopCollection(platform=None, stop=stop) for stop in stops if id(stop) not in paired
    )

    return result


def _pair_by_distance_within_places(
    collections: list[FetchRelationBusStopCollection],
    hints: _Hints,
) -> list[FetchRelationBusStopCollection]:
    """
    Within one place, give each stop position to the platform it stands beside.

    Collections are put together by name, and a stop position carries the bare name of
    its place while a platform often carries a ref alongside it. The one whose name has
    no ref therefore matches the stop position exactly and takes it, whichever side of
    the road each of them is actually on: at Bladen Close that paired the stop position
    with a platform 20 m away over the one 5 m away, and left the near side looking as
    though it had no stop position to add. A stop position no name group had a platform
    for stands alone for the same reason, beside a platform that would gladly take it.

    The stops of one place are already worked out for stop areas, which goes by the name
    on the sign and so reaches across those groups. Settling the pairs again over that
    wider group is what puts each one back on its own side.
    """
    slots: dict[int, list[int]] = defaultdict(list)  # collections a stop position can go to
    lone: dict[int, list[int]] = defaultdict(list)  # stop positions standing on their own

    for i, collection in enumerate(collections):
        if collection.groupId < 0:
            continue
        if collection.platform is not None:
            slots[collection.groupId].append(i)
        elif collection.stop is not None:
            lone[collection.groupId].append(i)

    result = list(collections)
    emptied: set[int] = set()

    for group, indices in slots.items():
        loners = lone.get(group, ())

        # one platform and nothing loose beside it is already the only pairing there is
        if len(indices) < 2 and not loners:
            continue

        # where each one is now, so it can be put back if the assignment does not want it
        sources = [(i, result[i].stop) for i in indices if result[i].stop is not None]
        sources += [(i, result[i].stop) for i in loners]
        if not sources:
            continue

        platforms = [result[i].platform for i in indices]

        costs = _pairing_costs(platforms, [stop for _, stop in sources], hints)
        row_ind, col_ind = linear_sum_assignment(costs)
        taken = {
            indices[i]: sources[j][1]
            for i, j in zip(row_ind, col_ind, strict=False)
            if costs[i, j] < _WRONG_DIRECTION
        }
        # the stops are not hashable, and two of them are never the same node anyway
        moved = {id(stop) for stop in taken.values()}

        for i in indices:
            result[i] = replace(result[i], stop=taken.get(i))

        # a lone one the assignment took now lives on its platform, and the collection it
        # came from has nothing left in it
        for i in loners:
            if id(result[i].stop) in moved:
                emptied.add(i)

        # more stop positions than platforms to hold them: the ones left over keep
        # standing on their own rather than falling out here
        for i, stop in sources:
            if id(stop) not in moved and i not in loners:
                result.append(FetchRelationBusStopCollection(platform=None, stop=stop, groupId=group))

    return [collection for i, collection in enumerate(result) if i not in emptied]


def _pick_best(
    elements: list[FetchRelationBusStop],
) -> tuple[tuple[FetchRelationBusStop, ...], tuple[FetchRelationBusStop, ...]]:
    if not elements:
        return (), ()
    elements_explicit = tuple(e for e in elements if e.highway == 'bus_stop')
    elements_implicit = tuple(e for e in elements if e.highway != 'bus_stop')
    return elements_explicit, elements_implicit


@trace
def _assign(
    primary: Sequence[FetchRelationBusStop],
    elements: Sequence[FetchRelationBusStop],
    hints: _Hints,
) -> list[FetchRelationBusStop | None]:
    """
    Pair each of `primary` with the element that goes with it, closest pairs first.

    No element is ever given to two of them. A stop position sits on one side of a road
    and serves the platform on that side, so handing the one node to both platforms of a
    place would say the buses in each direction halt in the same spot - and would leave
    the platform that has no stop position of its own looking as though it already had
    one. Whichever of `primary` the assignment cannot pair off gets None instead, which
    is what offers the mapper a stop position to add.
    """
    if not elements:
        return [None] * len(primary)

    # A stop position the platform's buses do not serve is not paired with it, as that
    # would leave the platform looking as though it had one of its own.
    costs = _pairing_costs(primary, elements, hints)

    # the Hungarian algorithm, which pairs off as many as it can for the least total
    # cost; on a lopsided matrix it simply leaves the extras unpaired
    row_ind, col_ind = linear_sum_assignment(costs)

    result: list[FetchRelationBusStop | None] = [None] * len(primary)
    for i, j in zip(row_ind, col_ind, strict=False):
        if costs[i, j] < _WRONG_DIRECTION:
            result[i] = elements[j]

    return result


def _stop_area_key(collection: FetchRelationBusStopCollection) -> str:
    """
    What makes two stops part of one place: the name on the sign.

    Deliberately the `name` tag rather than the collection's display name, which has the
    stop letter appended — "The Orchards A" and "The Orchards B" are the two sides of one
    road, and grouping by display name would never put them together.
    """
    for stop in (collection.platform, collection.stop):
        if stop is not None and (name := stop.placeName.strip()):
            return normalize_name(name, lower=True, special=True, whitespace=True)

    return ''


def assign_stop_area_groups(
    collections: list[FetchRelationBusStopCollection],
    search_area: float = STOP_AREA_SEARCH_AREA,
) -> list[FetchRelationBusStopCollection]:
    """
    Mark which collections a stop_area relation would bring together.

    Not the same grouping as the collections themselves, which pair a platform with the
    stop position serving it and so keep to a tight radius. The stops of one place can be
    much further apart, so this reaches further and goes by name alone. Stops with no name
    are left ungrouped, as there is nothing to say they belong together.
    """
    named = [(i, collection) for i, collection in enumerate(collections) if _stop_area_key(collection)]
    if not named:
        return collections

    coordinates = tuple(radians_tuple(collection.best.latLng) for _, collection in named)
    tree = BallTree(coordinates, metric='haversine')
    nearby = tree.query_radius(coordinates, r=radians(search_area / 111_111))

    G = nx.Graph()  # noqa: N806

    for position, (index, collection) in enumerate(named):
        G.add_node(index)

        for other in nearby[position]:
            if other == position:
                continue

            other_index, other_collection = named[other]
            if _stop_area_key(collection) == _stop_area_key(other_collection):
                G.add_edge(index, other_index)

    group_of: dict[int, int] = {}

    for group_id, component in enumerate(nx.connected_components(G)):
        for index in component:
            group_of[index] = group_id

    return [replace(collection, groupId=group_of.get(i, -1)) for i, collection in enumerate(collections)]
