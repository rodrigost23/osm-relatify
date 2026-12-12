"""Stop and platform members of a relation that would be dropped or reinterpreted on load."""

from models.fetch_relation import (
    FetchRelationBusStop,
    FetchRelationBusStopCollection,
    assign_none_members,
    find_unmatched_members,
)


def _stop(node_id: int, public_transport: str, **tags: str) -> FetchRelationBusStop:
    return FetchRelationBusStop.from_data(
        {
            'type': 'node',
            'id': node_id,
            'lat': 53.2,
            'lon': -4.5,
            'tags': {'public_transport': public_transport, 'name': 'Stop', **tags},
        }
    )


def _member(ref: int, role: str, type_: str = 'node') -> dict:
    return {'type': type_, 'ref': ref, 'role': role}


def test_members_that_match_what_loaded_are_not_reported():
    collection = FetchRelationBusStopCollection(
        platform=_stop(1, 'platform'), stop=_stop(2, 'stop_position')
    )
    relation = {'members': [_member(2, 'stop_entry_only'), _member(1, 'platform_entry_only')]}

    assert find_unmatched_members([collection], relation) == []


def test_a_member_nothing_loaded_stands_for_is_reported_as_not_found():
    relation = {'members': [_member(9, 'platform'), _member(8, 'stop', 'way')]}

    unmatched = find_unmatched_members([], relation)

    assert [(m.type, m.id, m.role, m.reason) for m in unmatched] == [
        ('node', '9', 'platform', 'not_found'),
        ('way', '8', 'stop', 'not_found'),
    ]


def test_a_stop_position_called_a_platform_is_reported_and_not_made_a_member():
    collection = FetchRelationBusStopCollection(platform=None, stop=_stop(2, 'stop_position'))
    relation = {'members': [_member(2, 'platform')]}

    [unmatched] = find_unmatched_members([collection], relation)
    [assigned] = assign_none_members([collection], relation)

    assert unmatched.reason == 'wrong_role'
    assert unmatched.latLng == (53.2, -4.5)
    assert unmatched.description == 'stop position'
    assert assigned.stop is not None
    assert not assigned.stop.member


def test_a_platform_called_a_stop_is_reported():
    collection = FetchRelationBusStopCollection(platform=_stop(1, 'platform'), stop=None)
    relation = {'members': [_member(1, 'stop')]}

    [unmatched] = find_unmatched_members([collection], relation)

    assert unmatched.reason == 'wrong_role'


def test_members_without_a_stop_role_are_left_alone():
    relation = {'members': [_member(5, '', 'way'), _member(6, 'forward', 'way'), _member(7, '', 'relation')]}

    assert find_unmatched_members([], relation) == []
