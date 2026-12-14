"""Pairing each platform with the stop position that serves it."""

from math import cos, radians

import pytest

from bus_collection_builder import (
    _distance,
    _distance_to_outline,
    _Hints,
    build_bus_stop_collections,
    name_unnamed_stop_positions,
    stop_position_headings,
)
from cython_lib.geoutils import haversine_distance
from models.fetch_relation import FetchRelationBusStop
from models.stop_area import StopArea

LAT = 51.5574


def _stop(id, tags, lat=LAT, lon=-1.7792):
    return FetchRelationBusStop.from_data({'id': id, 'type': 'node', 'lat': lat, 'lon': lon, 'tags': tags})


def _platform(id, name='Durham Street', **kwargs):
    return _stop(id, {'name': name, 'public_transport': 'platform', 'highway': 'bus_stop', 'bus': 'yes'}, **kwargs)


def _position(id, name='Durham Street', **kwargs):
    return _stop(id, {'name': name, 'public_transport': 'stop_position', 'bus': 'yes'}, **kwargs)


def _way_platform(id, outline, name='Durham Street', tags=None):
    """A platform mapped as a way: its center is the middle of the bounds of its outline."""
    lats, lons = [lat for lat, _ in outline], [lon for _, lon in outline]
    data = {
        'id': id,
        'type': 'way',
        'lat': (min(lats) + max(lats)) / 2,
        'lon': (min(lons) + max(lons)) / 2,
        'tags': tags or {'name': name, 'public_transport': 'platform', 'bus': 'yes'},
    }
    return FetchRelationBusStop.from_data(data), {f'way/{id}': tuple(outline)}


def _pairs(
    bus_stops,
    headings=None,
    stop_areas=(),
    driving_side=None,
    route_node_ids=None,
    oneway_node_ids=None,
    outlines=None,
):
    return [
        (c.platform.id if c.platform else None, c.stop.id if c.stop else None)
        for c in build_bus_stop_collections(
            bus_stops,
            headings,
            stop_areas,
            driving_side,
            route_node_ids or frozenset(),
            oneway_node_ids or frozenset(),
            outlines or {},
        )
    ]


def test_each_side_of_the_road_keeps_its_own_stop_position():
    pairs = _pairs([_platform(1, lat=LAT + 0.0001), _platform(2), _position(3, lat=LAT + 0.00011)])

    assert sorted(pairs) == [('1', '3'), ('2', None)]


def test_the_far_platform_is_left_without_one_to_offer_it_its_own():
    """One node cannot be where the buses halt in both directions, so it serves one side."""
    pairs = _pairs([_platform(1), _platform(2, lon=-1.7794), _position(3, lon=-1.77941)])

    assert sorted(pairs) == [('1', None), ('2', '3')]


def test_a_platform_and_its_stop_position_still_pair_up():
    assert _pairs([_platform(1), _position(2)]) == [('1', '2')]


def test_a_bare_named_stop_position_joins_only_the_side_it_stands_on():
    """
    The two sides of a road are told apart by the ref in their names, and the stop
    position between them carries the bare name, matching both of them equally well.
    """
    pairs = _pairs(
        [
            _stop(
                1,
                {'name': 'Durham Street', 'ref': 'swimjdj', 'public_transport': 'platform', 'highway': 'bus_stop'},
                lat=51.5575443,
                lon=-1.7791651,
            ),
            _stop(
                2,
                {'name': 'Durham Street', 'ref': 'swidmat', 'public_transport': 'platform', 'highway': 'bus_stop'},
                lat=51.5574168,
                lon=-1.7792915,
            ),
            _position(3, lat=51.5574325, lon=-1.7792146),
        ]
    )

    assert sorted(pairs) == [('1', None), ('2', '3')]


def test_the_platform_without_a_ref_does_not_take_a_stop_position_off_the_far_side():
    """
    A stop position carries the bare name of its place, so the platform whose name has no
    ref matches it exactly and would take it whichever side of the road it stands on.
    """
    pairs = _pairs(
        [
            _stop(
                1,
                {'name': 'Bladen Close', 'public_transport': 'platform', 'highway': 'bus_stop'},
                lat=51.5274661,
                lon=-1.8007128,
            ),
            _stop(
                2,
                {'name': 'Bladen Close', 'ref': 'swiapwm', 'public_transport': 'platform', 'highway': 'bus_stop'},
                lat=51.5272639,
                lon=-1.8006972,
            ),
            _position(3, 'Bladen Close', lat=51.5272912, lon=-1.8006336),
        ]
    )

    assert sorted(pairs) == [('1', None), ('2', '3')]


_HIGH_STREET = [
    ('1465269924', 51.5230835, -1.7929290, 'platform', 'swiawmp'),
    ('1574764342', 51.5229704, -1.7928543, 'platform', None),
    ('14176056501', 51.5230096, -1.7929133, 'stop_position', None),
    ('14177644556', 51.5230082, -1.7929296, 'stop_position', None),
]


def _terminus():
    result = []
    for id, lat, lon, kind, ref in _HIGH_STREET:
        tags = {'name': 'High Street', 'public_transport': kind}
        if kind == 'platform':
            tags['highway'] = 'bus_stop'
        if ref:
            tags['ref'] = ref
        result.append(_stop(int(id), tags, lat=lat, lon=lon))
    return result


def test_a_spare_stop_position_is_not_dropped():
    """
    One name group held both stop positions and only one platform, and the one left over
    fell out of the collections: gone from the map, gone from the route on upload, and
    invisible to the platform that would then be offered a second one on top of it.
    """
    collections = build_bus_stop_collections(_terminus())

    kept = {c.stop.id for c in collections if c.stop is not None}
    assert kept == {'14176056501', '14177644556'}


def test_both_ends_of_a_terminus_keep_their_own_stop_position():
    pairs = _pairs(_terminus())

    assert sorted(pairs) == [('1465269924', '14177644556'), ('1574764342', '14176056501')]


# Capel Sardis in Anglesey: the stop position is for south-westbound buses, and stands
# nearer the north-eastbound platform than its own
SARDIS_SW = {'lat': 53.27326, 'lon': -4.5830832}
SARDIS_NE = {'lat': 53.2733668, 'lon': -4.5831179}
SARDIS_STOP = {'lat': 53.2733206, 'lon': -4.5831284}


def _sardis_platform(id, where, bearing):
    tags = {
        'name': 'Capel Sardis',
        'public_transport': 'platform',
        'highway': 'bus_stop',
        'bus': 'yes',
        'naptan:Bearing': bearing,
    }
    return _stop(id, tags, **where)


def _sardis_stop(direction='backward'):
    tags = {'name': 'Capel Sardis', 'public_transport': 'stop_position', 'bus': 'yes', 'direction': direction}
    return _stop(3, tags, **SARDIS_STOP)


def test_a_stop_position_goes_to_the_platform_its_buses_call_at():
    stops = [_sardis_platform(1, SARDIS_SW, 'SW'), _sardis_platform(2, SARDIS_NE, 'NE'), _sardis_stop()]

    assert sorted(_pairs(stops, {'3': 246.0})) == [('1', '3'), ('2', None)]


def test_without_a_direction_the_nearest_platform_takes_it():
    stops = [_sardis_platform(1, SARDIS_SW, 'SW'), _sardis_platform(2, SARDIS_NE, 'NE'), _sardis_stop()]

    assert sorted(_pairs(stops)) == [('1', None), ('2', '3')]


def test_a_lone_platform_is_not_given_a_stop_position_for_the_other_direction():
    stops = [_sardis_platform(2, SARDIS_NE, 'NE'), _sardis_stop()]

    assert sorted(_pairs(stops, {'3': 246.0}), key=str) == [('2', None), (None, '3')]


TRELAWNEY_PLATFORM = {'lat': 50.8448181, 'lon': -4.528776}
TRELAWNEY_STOP = {'lat': 50.8448646, 'lon': -4.5287684}
TRELAWNEY_FAR_SIDE = {'lat': 50.8449100, 'lon': -4.5287200}


def _trelawney_stops():
    platform = _stop(
        682268028,
        {
            'name': 'Trelawney Avenue',
            'public_transport': 'platform',
            'highway': 'bus_stop',
            'bus': 'yes',
            'naptan:Bearing': 'NW',
        },
        **TRELAWNEY_PLATFORM,
    )
    stop = _stop(
        14221288878,
        {'name': 'Trelawney Avenue', 'public_transport': 'stop_position', 'bus': 'yes', 'direction': 'forward'},
        **TRELAWNEY_STOP,
    )
    return [platform, stop]


TRELAWNEY_HEADINGS = {'14221288878': 131.0}
TRELAWNEY_AREA = StopArea(id=21447435, name='Trelawney Avenue', members=['node/682268028', 'node/14221288878'])


def test_a_stop_area_pairs_a_stop_position_with_a_platform_facing_the_other_way():
    pairs = _pairs(_trelawney_stops(), TRELAWNEY_HEADINGS, [TRELAWNEY_AREA], 'left')

    assert pairs == [('682268028', '14221288878')]


def test_without_the_stop_area_they_stay_apart():
    pairs = _pairs(_trelawney_stops(), TRELAWNEY_HEADINGS, driving_side='left')

    assert sorted(pairs, key=str) == [('682268028', None), (None, '14221288878')]


def test_a_stop_area_still_gives_the_stop_position_to_the_platform_its_buses_call_at():
    far_side = _stop(
        3,
        {
            'name': 'Trelawney Avenue',
            'public_transport': 'platform',
            'highway': 'bus_stop',
            'bus': 'yes',
            'naptan:Bearing': 'SE',
        },
        **TRELAWNEY_FAR_SIDE,
    )
    area = StopArea(id=21447435, name='Trelawney Avenue', members=[*TRELAWNEY_AREA.members, 'node/3'])

    pairs = _pairs([*_trelawney_stops(), far_side], TRELAWNEY_HEADINGS, [area])

    assert sorted(pairs, key=str) == [('3', '14221288878'), ('682268028', None)]


# node/682267945 is tagged NE-bound but stands on the SW-bound side of the B3263, and
# node/14220097586 the other way round; the stop position is for buses heading NE
BUS_SHELTER_NE_TAGGED = {'lat': 50.6710962, 'lon': -4.7237615}
BUS_SHELTER_SW_TAGGED = {'lat': 50.6711699, 'lon': -4.7239146}
BUS_SHELTER_STOP = {'lat': 50.6711313, 'lon': -4.7238838}
BUS_SHELTER_HEADINGS = {'14220239820': 63.0}


def _bus_shelter_stops():
    def platform(id, bearing, where):
        tags = {
            'name': 'Bus Shelter',
            'public_transport': 'platform',
            'highway': 'bus_stop',
            'bus': 'yes',
            'naptan:Bearing': bearing,
        }
        return _stop(id, tags, **where)

    stop = _stop(
        14220239820,
        {'name': 'Bus Shelter', 'public_transport': 'stop_position', 'bus': 'yes', 'direction': 'backward'},
        **BUS_SHELTER_STOP,
    )
    return [
        platform(682267945, 'NE', BUS_SHELTER_NE_TAGGED),
        platform(14220097586, 'SW', BUS_SHELTER_SW_TAGGED),
        stop,
    ]


def test_a_stop_position_goes_to_the_platform_on_the_side_its_buses_keep_to():
    pairs = _pairs(_bus_shelter_stops(), BUS_SHELTER_HEADINGS, driving_side='left')

    assert sorted(pairs) == [('14220097586', '14220239820'), ('682267945', None)]


def test_where_traffic_keeps_right_the_far_side_takes_it():
    pairs = _pairs(_bus_shelter_stops(), BUS_SHELTER_HEADINGS, driving_side='right')

    assert sorted(pairs) == [('14220097586', None), ('682267945', '14220239820')]


def test_without_a_driving_side_naptan_bearings_decide():
    pairs = _pairs(_bus_shelter_stops(), BUS_SHELTER_HEADINGS)

    assert sorted(pairs) == [('14220097586', None), ('682267945', '14220239820')]


def test_the_side_of_the_road_agrees_with_naptan_where_naptan_is_right():
    stops = [_sardis_platform(1, SARDIS_SW, 'SW'), _sardis_platform(2, SARDIS_NE, 'NE'), _sardis_stop()]

    assert sorted(_pairs(stops, {'3': 246.0}, driving_side='left')) == [('1', '3'), ('2', None)]


def test_a_platform_straight_ahead_falls_back_to_naptan():
    ahead = _stop(
        1,
        {'name': 'Durham Street', 'public_transport': 'platform', 'highway': 'bus_stop', 'naptan:Bearing': 'S'},
        lat=LAT + 0.0002,
    )
    stop = _stop(2, {'name': 'Durham Street', 'public_transport': 'stop_position', 'direction': 'forward'})

    assert sorted(_pairs([ahead, stop], {'2': 0.0}, driving_side='left'), key=str) == [('1', None), (None, '2')]


def _road(nodes):
    return {'id': 9, 'nodes': nodes, 'tags': {}}


COORDINATES = {1: (53.0, -4.001), 2: (53.0, -4.0), 3: (53.0, -3.999)}


def test_headings_follow_the_way_direction():
    stop = _stop(2, {'name': 'X', 'public_transport': 'stop_position', 'direction': 'forward'})
    back = _stop(2, {'name': 'X', 'public_transport': 'stop_position', 'direction': 'backward'})

    assert round(stop_position_headings([stop], [_road([1, 2, 3])], COORDINATES)['2']) == 90
    assert round(stop_position_headings([back], [_road([1, 2, 3])], COORDINATES)['2']) == 270


def test_a_stop_position_without_a_one_way_direction_has_no_heading():
    both = _stop(2, {'name': 'X', 'public_transport': 'stop_position', 'direction': 'both'})
    untagged = _stop(2, {'name': 'X', 'public_transport': 'stop_position'})

    assert stop_position_headings([both, untagged], [_road([1, 2, 3])], COORDINATES) == {}


def test_a_stop_position_where_ways_meet_has_no_heading():
    stop = _stop(2, {'name': 'X', 'public_transport': 'stop_position', 'direction': 'forward'})

    assert stop_position_headings([stop], [_road([1, 2]), _road([2, 3])], COORDINATES) == {}


def _unnamed_position(id, **kwargs):
    return _stop(id, {'public_transport': 'stop_position', 'bus': 'yes'}, **kwargs)


def test_an_unnamed_stop_position_beside_a_platform_pairs_with_it():
    """Farrar Road in Bangor: the stop position was mapped without a name."""
    stops = name_unnamed_stop_positions([_platform(1, 'Farrar Road'), _unnamed_position(2, lat=LAT + 0.00005)])

    assert _pairs(stops) == [('1', '2')]
    assert 'name' not in stops[1].tags


def test_an_unnamed_stop_position_far_from_any_platform_stays_unnamed():
    stops = name_unnamed_stop_positions([_platform(1, 'Farrar Road'), _unnamed_position(2, lat=LAT + 0.001)])

    assert stops[1].placeName == ''


def test_an_unnamed_stop_position_takes_the_nearest_platform():
    stops = name_unnamed_stop_positions(
        [
            _platform(1, 'Farrar Road'),
            _platform(3, 'Deiniol Road', lat=LAT + 0.0002),
            _unnamed_position(2, lat=LAT + 0.00015),
        ]
    )

    assert stops[2].placeName == 'Deiniol Road'


def test_a_named_stop_position_keeps_its_name():
    stops = name_unnamed_stop_positions([_platform(1, 'Farrar Road'), _position(2, 'Something Else')])

    assert stops[1].placeName == 'Something Else'


# a platform between two stop positions, one 5.6 m away and the other 6.0 m
def _between():
    return [_platform(1), _position(2, lat=LAT + 0.00005), _position(3, lat=LAT - 0.000054)]


def test_the_nearer_of_two_stop_positions_is_paired_when_the_route_uses_neither():
    assert sorted(_pairs(_between()), key=str) == [('1', '2'), (None, '3')]


def test_a_stop_position_on_the_route_wins_when_two_are_about_as_near():
    pairs = _pairs(_between(), route_node_ids={3})

    assert sorted(pairs, key=str) == [('1', '3'), (None, '2')]


def test_a_stop_position_on_the_route_wins_when_it_is_only_a_little_further():
    """A platform between two carriageways goes with the one the route uses: 8.0 m against 5.6 m."""
    stops = [_platform(1), _position(2, lat=LAT + 0.00005), _position(3, lat=LAT - 0.000072)]

    assert sorted(_pairs(stops, route_node_ids={3}), key=str) == [('1', '3'), (None, '2')]


def test_a_clearly_nearer_stop_position_beats_one_on_the_route():
    """The route only settles a tie; a stop position 11 m further is not one."""
    stops = [_platform(1), _position(2, lat=LAT + 0.00005), _position(3, lat=LAT - 0.00015)]

    assert sorted(_pairs(stops, route_node_ids={3}), key=str) == [('1', '2'), (None, '3')]


def test_without_the_route_known_distance_alone_decides():
    """A further download says nothing of which ways the route uses."""
    stops = [_platform(1), _position(2, lat=LAT + 0.00005), _position(3, lat=LAT - 0.000072)]

    assert sorted(_pairs(stops), key=str) == [('1', '2'), (None, '3')]


def test_being_on_the_route_does_not_pair_a_stop_position_the_platform_is_not_beside():
    """The side of the road is still told first; the route only chooses among those that serve it."""
    stops = [_platform(1, lon=-1.7791), _position(2)]

    pairs = _pairs(stops, {'2': 0.0}, driving_side='left', route_node_ids={2})

    assert sorted(pairs, key=str) == [('1', None), (None, '2')]


# BRT 70 in Rio de Janeiro (relation 22989719), Hospital de Bonsucesso - CPOR. Two platforms in
# the median between two one-way busways, so each is on the left of its own lane, though
# traffic keeps right. Only the south stop position is tagged, direction=forward on its way,
# which runs south; the north one is on the route.
BRT_NORTH_PLATFORM = {'lat': -22.8654203, 'lon': -43.24780145}
BRT_SOUTH_PLATFORM = {'lat': -22.86643445, 'lon': -43.24764625}
BRT_NORTH_STOP = {'lat': -22.8654227, 'lon': -43.2477416}
BRT_SOUTH_STOP = {'lat': -22.8664424, 'lon': -43.2477127}
BRT_HEADINGS = {'14484963358': 172.64}
BRT_ROUTE = {14480995428}
BRT_ONEWAY = {14480995428, 14484963358}


def _brt_stops(naptan_bearing=None):
    name = 'Hospital de Bonsucesso - CPOR'
    platform_tags = {'name': name, 'public_transport': 'platform', 'bus': 'yes'}
    if naptan_bearing:
        platform_tags['naptan:Bearing'] = naptan_bearing
    stop_tags = {'name': name, 'public_transport': 'stop_position', 'bus': 'yes'}

    return [
        _stop(1347372837, platform_tags, **BRT_NORTH_PLATFORM),
        _stop(1592390480, platform_tags, **BRT_SOUTH_PLATFORM),
        _stop(14480995428, stop_tags, **BRT_NORTH_STOP),
        _stop(14484963358, {**stop_tags, 'direction': 'forward'}, **BRT_SOUTH_STOP),
    ]


def test_median_platforms_on_one_way_roads_pair_with_the_stop_position_beside_them():
    pairs = _pairs(
        _brt_stops(),
        BRT_HEADINGS,
        driving_side='right',
        route_node_ids=BRT_ROUTE,
        oneway_node_ids=BRT_ONEWAY,
    )

    assert sorted(pairs) == [('1347372837', '14480995428'), ('1592390480', '14484963358')]


def test_the_side_of_the_road_would_swap_them_were_the_ways_not_one_way():
    """The control: without the exemption the far stop position is turned away, and they swap."""
    pairs = _pairs(_brt_stops(), BRT_HEADINGS, driving_side='right', route_node_ids=BRT_ROUTE)

    assert sorted(pairs) == [('1347372837', '14484963358'), ('1592390480', '14480995428')]


# BRT 60 and 70 in Rio de Janeiro, Cidade Alta. One station of two platform segments in a
# line, 113 m apart. The west one has a stop position on each carriageway, 8 m off, the one
# on the route 0.2 m nearer. The east one has none of its own.
CIDADE_ALTA_WEST_PLATFORM = {'lat': -22.8148036, 'lon': -43.2926808}
CIDADE_ALTA_EAST_PLATFORM = {'lat': -22.815066, 'lon': -43.29161595}
CIDADE_ALTA_ON_ROUTE = {'lat': -22.8147357, 'lon': -43.2926674}
CIDADE_ALTA_OTHER_SIDE = {'lat': -22.8148664, 'lon': -43.2927172}


def _cidade_alta():
    name = 'Cidade Alta'
    platform_tags = {'name': name, 'public_transport': 'platform', 'bus': 'yes'}
    stop_tags = {'name': name, 'public_transport': 'stop_position', 'bus': 'yes'}

    return [
        _stop(1347372866, platform_tags, **CIDADE_ALTA_WEST_PLATFORM),
        _stop(1593837392, platform_tags, **CIDADE_ALTA_EAST_PLATFORM),
        _stop(14480032424, stop_tags, **CIDADE_ALTA_ON_ROUTE),
        _stop(14480013375, stop_tags, **CIDADE_ALTA_OTHER_SIDE),
    ]


def test_the_platform_takes_the_stop_position_on_the_route_though_a_far_platform_is_nearer_the_other():
    """
    The pairs were chosen for the lowest total of distances, and the far platform's 113.9 m
    against 115.0 m outweighed the near one's 7.7 m against 7.9 m.
    """
    pairs = _pairs(
        _cidade_alta(),
        driving_side='right',
        route_node_ids={14480032424},
        oneway_node_ids={14480032424, 14480013375},
    )

    assert sorted(pairs) == [('1347372866', '14480032424'), ('1593837392', '14480013375')]


# BRT 51 in Rio de Janeiro, Padre João Cribbin. One 55 m platform between the two busways,
# with a stop position near each end: the route's at the south end, the other carriageway's
# at the north end. Measured to the middle of the platform the other one is the nearer,
# 21.8 m against 30.0 m; to the platform itself they are 7.8 m and 8.0 m.
PADRE_PLATFORM = [(-22.8761661, -43.4051239), (-22.87577, -43.4054461)]
PADRE_ON_ROUTE = {'lat': -22.8762185, 'lon': -43.4051752}
PADRE_OTHER_SIDE = {'lat': -22.8757792, 'lon': -43.405341}


def _padre_joao_cribbin():
    platform, outlines = _way_platform(730950615, PADRE_PLATFORM, name='Padre João Cribbin')
    stop_tags = {'name': 'Padre João Cribbin', 'public_transport': 'stop_position', 'bus': 'yes'}
    stops = [
        _stop(6846085171, stop_tags, **PADRE_ON_ROUTE),
        _stop(6846085170, stop_tags, **PADRE_OTHER_SIDE),
    ]
    return [platform, *stops], outlines


def test_a_long_platform_is_measured_to_where_it_is_nearest_the_stop_position():
    stops, outlines = _padre_joao_cribbin()

    pairs = _pairs(
        stops,
        driving_side='right',
        route_node_ids={6846085171},
        oneway_node_ids={6846085171, 6846085170},
        outlines=outlines,
    )

    assert sorted(pairs, key=str) == [('730950615', '6846085171'), (None, '6846085170')]


def test_a_long_platform_measured_to_its_middle_pairs_with_the_wrong_stop_position():
    """The control: without the outline it is the old distance to the middle."""
    stops, _ = _padre_joao_cribbin()

    pairs = _pairs(
        stops,
        driving_side='right',
        route_node_ids={6846085171},
        oneway_node_ids={6846085171, 6846085170},
    )

    assert sorted(pairs, key=str) == [('730950615', '6846085170'), (None, '6846085171')]


def _node_and_way_platforms(node_north=0.000045):
    """
    A platform node north of a stop position (5 m by default), and a platform way passing
    3 m south of it. Their refs make two groups of one place, which the stop position, bare,
    belongs to.
    """
    node = _stop(
        1,
        {'name': 'Durham Street', 'ref': 'N', 'public_transport': 'platform', 'highway': 'bus_stop', 'bus': 'yes'},
        lat=LAT + node_north,
    )
    way, outlines = _way_platform(
        2,
        [(LAT - 0.000027, -1.7792 - 0.0003), (LAT - 0.000027, -1.7792 + 0.0003)],
        tags={'name': 'Durham Street', 'ref': 'W', 'public_transport': 'platform', 'bus': 'yes'},
    )
    return node, way, outlines


def test_a_platform_node_takes_the_stop_position_over_a_platform_way_about_as_near():
    """5 m to the node and 3 m to the way: the way is nearer, but not by more than a way's 3 m."""
    node, way, outlines = _node_and_way_platforms()

    pairs = _pairs([node, way, _position(3, lat=LAT, lon=-1.7792)], outlines=outlines)

    assert sorted(pairs, key=str) == [('1', '3'), ('2', None)]


def test_a_platform_way_passing_clearly_nearer_keeps_the_stop_position():
    """12 m to the node and 3 m to the way: that is not a tie."""
    node, way, outlines = _node_and_way_platforms(node_north=0.000108)

    pairs = _pairs([node, way, _position(3, lat=LAT, lon=-1.7792)], outlines=outlines)

    assert sorted(pairs, key=str) == [('1', None), ('2', '3')]


def test_a_platform_node_far_from_the_stop_position_does_not_take_it_from_the_way_beside_it():
    """
    INTO in Rio: a platform way 5.6 m from the stop position and a platform node, which the
    relations do not use, 138 m away. The same name makes them one place.
    """
    way, outlines = _way_platform(
        2,
        [(LAT - 0.000045, -1.7792 - 0.0008), (LAT - 0.000045, -1.7792 + 0.0008)],
        name='INTO',
    )
    node = _platform(1, name='INTO', lat=LAT + 0.001242, lon=-1.7792)

    pairs = _pairs([node, way, _position(3, name='INTO', lat=LAT, lon=-1.7792)], outlines=outlines)

    assert sorted(pairs, key=str) == [('1', None), ('2', '3')]


def test_a_platform_node_and_a_platform_way_each_keep_a_stop_position_when_there_are_two():
    node, way, outlines = _node_and_way_platforms()

    pairs = _pairs(
        [node, way, _position(3, lat=LAT + 0.00004, lon=-1.7792), _position(4, lat=LAT - 0.00004, lon=-1.7792)],
        outlines=outlines,
    )

    assert sorted(pairs) == [('1', '3'), ('2', '4')]


def test_of_two_platform_ways_the_nearer_one_takes_the_only_stop_position():
    near, outlines = _way_platform(1, [(LAT - 0.00003, -1.7795), (LAT - 0.00003, -1.7789)])
    far, far_outlines = _way_platform(2, [(LAT - 0.00016, -1.7795), (LAT - 0.00016, -1.7789)])

    pairs = _pairs([near, far, _position(3, lon=-1.7792)], outlines={**outlines, **far_outlines})

    assert sorted(pairs, key=str) == [('1', '3'), ('2', None)]


def test_the_distance_to_a_line_is_to_its_nearest_point_wherever_along_it():
    east = 1 / (111_111 * cos(radians(LAT)))  # a meter, in degrees of longitude
    north = 1 / 111_111
    line = [(LAT, -1.7792), (LAT, -1.7792 + 100 * east)]

    # beside the middle of the segment, not at a corner
    assert _distance_to_outline((LAT + 10 * north, -1.7792 + 50 * east), line) == pytest.approx(10, abs=0.05)
    # beyond the end, so the end itself is the nearest
    assert _distance_to_outline((LAT, -1.7792 + 120 * east), line) == pytest.approx(20, abs=0.05)
    # the nearest of several segments
    bent = [*line, (LAT + 30 * north, -1.7792 + 100 * east)]
    assert _distance_to_outline((LAT + 20 * north, -1.7792 + 90 * east), bent) == pytest.approx(10, abs=0.05)
    # a line that is one point is that point
    assert _distance_to_outline((LAT + 5 * north, -1.7792), [(LAT, -1.7792), (LAT, -1.7792)]) == pytest.approx(
        5, abs=0.05
    )


def test_a_platform_without_an_outline_is_measured_to_its_center():
    platform, stop = _platform(1), _position(2, lat=LAT + 0.0001)

    assert _distance(platform, stop, _Hints({}, {}, None)) == pytest.approx(haversine_distance(platform.latLng, stop.latLng))


def test_naptan_still_rules_out_a_stop_position_on_a_one_way_road():
    """Only the side of the road is set aside there; a platform NaPTAN says faces the other way is still not paired."""
    pairs = _pairs(
        _brt_stops(naptan_bearing='N'),
        BRT_HEADINGS,
        driving_side='right',
        route_node_ids=BRT_ROUTE,
        oneway_node_ids=BRT_ONEWAY,
    )

    # the tagged stop position heads south, so a platform marked northbound is not its own
    assert ('1592390480', '14484963358') not in pairs
