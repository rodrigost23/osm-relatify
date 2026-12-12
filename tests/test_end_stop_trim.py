from cython_lib.route import trim_to_end_stops
from models.element_id import ElementId
from models.fetch_relation import FetchRelationBusStop, FetchRelationBusStopCollection, FetchRelationElement
from models.final_route import FinalRoute, FinalRouteWay
from overpass import end_way_cut_nodes, organize_ways


def _way(id, lat_lngs, nodes=None):
    return FetchRelationElement(
        id=ElementId(id),
        member=True,
        oneway=False,
        roundabout=False,
        nodes=nodes if nodes is not None else list(range(len(lat_lngs))),
        latLngs=lat_lngs,
        connectedTo=[],
        turn_in_place_start=False,
        turn_in_place_end=False,
    )


def _stop(id, lat_lng, role='stop_position'):
    return FetchRelationBusStop(
        id=ElementId(id),
        type='node',
        member=True,
        latLng=lat_lng,
        tags={},
        name='',
        groupName='',
        highway=None,
        public_transport=role,
    )


def _route(ways, first, last, tags=None):
    route_ways = tuple(FinalRouteWay(way=way, reversed_latLngs=False) for way in ways)
    stops = (
        FetchRelationBusStopCollection(platform=None, stop=first),
        FetchRelationBusStopCollection(platform=None, stop=last),
    )
    return FinalRoute(
        ways=route_ways,
        latLngs=tuple(p for way in ways for p in way.latLngs),
        busStops=stops,
        tags=tags or {},
    )


A, B, C, D, E = (0.0, 0.0), (0.0, 1.0), (0.0, 2.0), (0.0, 3.0), (0.0, 4.0)


def test_pieces_before_the_first_and_after_the_last_stop_are_left_out():
    before = _way('1_1_2', [A, B])
    first = _way('1_2_2', [B, C])
    middle = _way('2', [C, D])
    last = _way('3_1_2', [D, E])
    after = _way('3_2_2', [E, (0.0, 5.0)])
    route = _route([before, first, middle, last, after], _stop('10', B), _stop('11', E))

    trimmed = trim_to_end_stops(route)

    assert [w.way.id for w in trimmed.ways] == ['1_2_2', '2', '3_1_2']
    assert trimmed.latLngs == (B, C, D, E)
    assert [w.id for w in trimmed.extraWaysToUpdate] == ['1_1_2', '3_2_2']


def test_a_route_that_starts_and_ends_at_its_stops_is_unchanged():
    route = _route([_way('1', [A, B]), _way('2', [B, C])], _stop('10', A), _stop('11', C))

    assert trim_to_end_stops(route) is route


def test_a_stop_in_the_middle_of_a_piece_leaves_the_route_alone():
    route = _route([_way('1', [A, B, C])], _stop('10', B), _stop('11', C))

    assert trim_to_end_stops(route) is route


def test_pieces_of_another_way_are_not_left_out():
    other = _way('7', [A, B])
    first = _way('1', [B, C])
    route = _route([other, first], _stop('10', B), _stop('11', C))

    assert trim_to_end_stops(route) is route


def test_a_roundtrip_is_not_trimmed():
    route = _route(
        [_way('1_1_2', [A, B]), _way('1_2_2', [B, C])], _stop('10', B), _stop('11', C), tags={'roundtrip': 'yes'}
    )

    assert trim_to_end_stops(route) is route


def test_without_a_stop_position_nothing_is_trimmed():
    route = _route([_way('1_1_2', [A, B]), _way('1_2_2', [B, C])], None, _stop('11', C))

    assert trim_to_end_stops(route) is route


def _osm_way(id, nodes):
    return {'id': id, 'nodes': nodes}


def test_a_way_is_cut_at_an_extra_node_and_the_pieces_are_connected():
    ways, connected, _ = organize_ways([_osm_way(1, [1, 2, 3, 4])], set(), {3})

    assert [w['nodes'] for w in ways] == [[1, 2, 3], [3, 4]]
    assert connected[ways[0]['id']] == {ways[1]['id']}


def test_without_extra_nodes_a_lone_way_is_not_cut():
    ways, _, _ = organize_ways([_osm_way(1, [1, 2, 3, 4])], set())

    assert [w['nodes'] for w in ways] == [[1, 2, 3, 4]]


def _node(id, public_transport=None):
    tags = {'public_transport': public_transport} if public_transport else {}
    return {'type': 'node', 'id': id, 'tags': tags}


def test_stop_positions_on_the_first_and_last_way_are_cut_points():
    ways = [_osm_way(1, [1, 2, 3]), _osm_way(2, [3, 4, 5]), _osm_way(3, [5, 6, 7])]
    stops = [_node(2, 'stop_position'), _node(4, 'stop_position'), _node(6, 'stop_position'), _node(1, 'platform')]

    assert end_way_cut_nodes((1, 2, 3), ways, stops, {}) == {2, 6}


def test_without_member_ways_nothing_is_cut():
    assert end_way_cut_nodes((), [_osm_way(1, [1, 2])], [_node(2, 'stop_position')], {}) == set()
