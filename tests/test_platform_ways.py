"""A platform mapped as a way, tagged public_transport=platform and bus=yes, in no stop area."""

from models.bounding_box import BoundingBox
from models.fetch_relation import FetchRelationBusStop, PublicTransport
from overpass import build_query, preprocess_elements, stop_elements


def test_a_platform_way_without_highway_is_downloaded_not_only_a_node():
    bb = BoundingBox(minlat=53.3, minlon=-4.7, maxlat=53.4, maxlon=-4.6)
    query = build_query([bb], [bb], 60, 'bus')

    assert 'nwr[public_transport=platform][bus=yes][!highway]' in query
    assert 'node[public_transport=platform][bus=yes][!highway]' not in query


def test_a_platform_way_becomes_a_platform_at_its_center():
    way = {
        'type': 'way',
        'id': 7,
        'center': {'lat': 53.2, 'lon': -4.5},
        'tags': {'public_transport': 'platform', 'bus': 'yes'},
    }

    [element] = stop_elements(preprocess_elements([way]), {})
    stop = FetchRelationBusStop.from_data(element)

    assert stop.type == 'way'
    assert stop.latLng == (53.2, -4.5)
    assert stop.public_transport == PublicTransport.PLATFORM
