"""A platform mapped as a way, tagged public_transport=platform and bus=yes, in no stop area."""

import pytest

from models.bounding_box import BoundingBox
from models.fetch_relation import FetchRelationBusStop, PublicTransport
from overpass import build_query, platform_outlines, preprocess_elements, stop_elements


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


def _way_with_outline():
    # way/730950615 as `out tags geom` returns it: bounds and geometry, no center
    return {
        'type': 'way',
        'id': 730950615,
        'bounds': {'minlat': -22.8761661, 'minlon': -43.4054461, 'maxlat': -22.87577, 'maxlon': -43.4051239},
        'geometry': [{'lat': -22.8761661, 'lon': -43.4051239}, {'lat': -22.87577, 'lon': -43.4054461}],
        'tags': {'public_transport': 'platform', 'bus': 'yes'},
    }


def test_a_platform_way_downloaded_with_its_outline_is_at_the_middle_of_its_bounds():
    [element] = stop_elements(preprocess_elements([_way_with_outline()]), {})
    stop = FetchRelationBusStop.from_data(element)

    assert stop.latLng == pytest.approx((-22.87596805, -43.405285))


def test_preprocessing_twice_gives_the_same_middle():
    """The elements are held by a cache and come back through here again."""
    [once] = preprocess_elements([_way_with_outline()])
    first = (once['lat'], once['lon'])
    [twice] = preprocess_elements([once])

    assert (twice['lat'], twice['lon']) == first


def test_the_outline_of_a_platform_way_is_kept_by_its_id():
    node = {'type': 'node', 'id': 1, 'lat': 53.2, 'lon': -4.5, 'tags': {'highway': 'bus_stop'}}
    relation = {
        'type': 'relation',
        'id': 2,
        'bounds': {'minlat': 53, 'minlon': -4, 'maxlat': 54, 'maxlon': -3},
        'members': [],
        'tags': {'public_transport': 'platform'},
    }

    outlines = platform_outlines(preprocess_elements([node, _way_with_outline(), relation]))

    assert outlines == {'way/730950615': ((-22.8761661, -43.4051239), (-22.87577, -43.4054461))}


def test_the_outline_is_asked_for_on_the_ways_and_areas_and_not_on_the_nodes():
    bb = BoundingBox(minlat=53.3, minlon=-4.7, maxlat=53.4, maxlon=-4.6)
    query = build_query([bb], [bb], 60, 'bus')

    area = '(53.300000,-4.700000,53.400000,-4.600000)'

    assert f'nwr[public_transport=platform][bus=yes][!highway]{area};out tags geom qt;' in query
    assert 'way(r.r:platform);out tags geom qt;' in query
    assert f'node[highway=bus_stop]{area};out tags center qt;' in query
