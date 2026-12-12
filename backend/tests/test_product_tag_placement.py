from copy import deepcopy
from datetime import date, datetime, timedelta
from unittest.mock import patch
from zoneinfo import ZoneInfo

import pytest

from omashu import engine
from omashu.db import Error
from omashu.product_tags import cached_product_tags, classify_product, with_product_tags
from test_batch_execution import _make_exec_client, _seed_sku
from test_storage_priority import fixture


def setup_scan():
    client, db, _, _, headers, _ = _make_exec_client()
    _seed_sku(client, headers, 'BLANKET', 'Fleece blanket', 'BLANKET-01', 'S', .3)
    _seed_sku(client, headers, 'ORDINARY', 'Plain shipping supplies', 'PLAIN-01', 'S', .3)
    state, _, _, _ = fixture()
    db.warehouse_state.update(layout=state['layout'])
    day = datetime.now(ZoneInfo('Asia/Colombo')).date()
    db.demand_events.append({'id': 'CHRISTMAS-RUSH', 'event': {
        'name': 'Christmas rush', 'seasonTag': 'festive',
        'date': (day + timedelta(days=7)).isoformat(), 'multiplier': 3,
    }})
    manifest = client.post('/api/intake/manifests', headers=headers,
                           json={'label': 'AI tagged delivery'}).json()['manifest']
    return client, db, headers, f"/api/intake/manifests/{manifest['id']}/scan", day


def test_semantic_tags_reach_first_scan_scoring_and_change_later_placement():
    client, db, headers, path, day = setup_scan()
    with patch('omashu.product_tags.suggest_product_tags',
               return_value={'tags': ['christmas'], 'source': 'llm'}) as llm:
        with patch('omashu.warehouse.recommend_storage', wraps=engine.recommend_storage) as score:
            response = client.post(path, headers=headers, json={'barcode': 'BLANKET-01'})
        response.raise_for_status()
        llm.assert_called_once_with('Fleece blanket')
        scored_sku = score.call_args.args[1]
        assert 'christmas' in scored_sku['seasonTags']
        assert scored_sku['aiEventTags'] == ['christmas']
        assert next(item for item in score.call_args.kwargs['catalogue']
                    if item['id'] == 'BLANKET')['aiEventTags'] == ['christmas']

    result = response.json()
    assert result['productEventTags']['tags'] == ['christmas']
    assert result['productEventTags']['adjustedDemand'] == pytest.approx(.3 * (1 + 2 * 23 / 30))
    assert 'AI event tags: christmas considered before placement' in result['rankedTop3'][0]['trace']['reason']
    assert 'AI event tags: christmas considered before placement' in db.sort_cart_items[0]['trace']['reason']
    stored = next(row['item'] for row in db.skus if row['id'] == 'BLANKET')
    assert stored['aiEventTags'] == ['christmas']

    # Identical stock, pending inbound, weights, and layout; only the learned tags differ.
    # Saved Christmas demand protects the remaining fast-access capacity for holiday goods.
    with patch('omashu.main.recommend_storage', wraps=engine.recommend_storage) as recommend:
        future = client.post('/api/placements/recommend', headers=headers,
                             json={'skuId': 'ORDINARY', 'quantity': 1, 'planningDate': day.isoformat()})
    future.raise_for_status()
    args, kwargs = recommend.call_args.args, deepcopy(recommend.call_args.kwargs)
    for item in kwargs['catalogue']:
        if item['id'] == 'BLANKET':
            item['seasonTags'] = item.pop('aiBaseSeasonTags')
            for key in ('aiEventTags', 'aiTaggingName', 'aiTaggingModel'):
                item.pop(key, None)
    without_tags = engine.recommend_storage(*args, **kwargs)
    assert without_tags['recommendation']['binId'] == 'B1'
    assert future.json()['recommendation']['binId'] == 'B2'
    assert db.inventory == [] and db.stock_movements == []


def test_classification_happens_before_warehouse_lock_and_repeated_scans_reuse_tags():
    client, db, headers, path, _ = setup_scan()
    order = []
    # The warehouse lock is obtained through state(); record that SQL boundary.
    original_execute = db.execute

    def execute(sql, *args, **kwargs):
        if 'warehouse_state' in sql and 'FOR UPDATE' in sql:
            order.append('lock')
        return original_execute(sql, *args, **kwargs)

    def infer(_name):
        order.append('llm')
        return {'tags': ['christmas'], 'source': 'llm'}

    with patch.object(db, 'execute', side_effect=execute), patch(
        'omashu.product_tags.suggest_product_tags', side_effect=infer,
    ) as llm:
        keyed_headers = {**headers, 'Idempotency-Key': 'ai-tags-first-scan'}
        first = client.post(path, headers=keyed_headers, json={'barcode': 'BLANKET-01'})
        first.raise_for_status()
        replay = client.post(path, headers=keyed_headers, json={'barcode': 'BLANKET-01'})
        replay.raise_for_status()
        assert replay.json() == first.json()
        assert len(db.sort_cart_items) == 1
        second = client.post(path, headers=headers, json={'barcode': 'BLANKET-01'})
        second.raise_for_status()
    assert order[0] == 'llm' and order[1] == 'lock'
    assert llm.call_count == 1
    assert second.json()['productEventTags']['tags'] == ['christmas']


def test_llm_failure_keeps_scan_usable_without_claiming_new_tags_were_used():
    client, db, headers, path, _ = setup_scan()
    with patch('omashu.product_tags.suggest_product_tags',
               side_effect=Error(503, 'TAGGING_UNAVAILABLE', 'Unavailable')):
        response = client.post(path, headers=headers, json={'barcode': 'BLANKET-01'})
    response.raise_for_status()
    assert response.json()['productEventTags'] is None
    assert 'AI event tags:' not in response.json()['rankedTop3'][0]['trace']['reason']
    assert 'aiEventTags' not in next(row['item'] for row in db.skus if row['id'] == 'BLANKET')
    assert db.inventory == [] and db.stock_movements == []


def test_ai_tags_cannot_bypass_hard_bin_checks():
    client, db, headers, path, _ = setup_scan()
    for bin_ in db.warehouse_state['layout']['bins']:
        bin_['status'] = 'RESTRICTED'
    with patch('omashu.product_tags.suggest_product_tags',
               return_value={'tags': ['christmas'], 'source': 'llm'}):
        response = client.post(path, headers=headers, json={'barcode': 'BLANKET-01'})
    assert response.status_code == 409
    assert response.json()['error']['code'] == 'NO_ELIGIBLE_BIN'
    assert db.sort_cart_items == [] and db.inventory == [] and db.stock_movements == []


def tagged(tags):
    sku = {'id': 'TEST', 'name': 'Fleece blanket', 'expectedDemand': .3, 'seasonTags': ['general']}
    return with_product_tags(sku, {'name': sku['name'], 'model': 'test:free', 'tags': tags})


def test_inferred_christmas_tags_do_not_boost_new_year_or_expired_events():
    sku = tagged(['christmas', 'holidays'])
    day = date(2026, 12, 18)
    base = {'seasonTag': 'festive', 'multiplier': 3, 'date': '2026-12-25'}
    assert engine.demand_for(sku, [{**base, 'name': 'Christmas rush'}], day) > .3
    assert engine.demand_for(sku, [{**base, 'name': 'New Year rush'}], day) == .3
    assert engine.demand_for(sku, [{**base, 'name': 'Christmas rush', 'date': '2026-12-17'}], day) == .3
    assert engine.demand_for(sku, [{**base, 'name': 'Christmas rush', 'date': '2027-02-01'}], day) == .3
    assert engine.demand_for(sku, [], day) == .3
    assert engine.demand_for(sku, [{**base, 'name': 'December rush', 'seasonTag': 'year_end'}], day) > .3


@pytest.mark.parametrize('tag,day,expected', [
    ('eleven_eleven', date(2026, 11, 4), '2026-11-11'),
    ('black_friday', date(2026, 11, 20), '2026-11-27'),
    ('valentines', date(2027, 2, 7), '2027-02-14'),
])
def test_special_dates_have_real_calendar_windows(tag, day, expected):
    with patch.object(engine, 'public_holidays', return_value=[]):
        events = engine.seasonal_events(day)
    assert next(event for event in events if event['seasonTag'] == tag)['date'] == expected
    assert engine.demand_for(tagged([tag]), events, day) > .3
    assert engine.demand_for(tagged([]), events, day) == .3


def test_holiday_and_festival_tags_match_official_calendar_events():
    day = date(2026, 5, 1)
    rows = [{'date': '2026-05-02', 'name': 'Vesak Day'}]
    with patch.object(engine, 'public_holidays', return_value=rows):
        events = engine.seasonal_events(day)
    assert engine.demand_for(tagged(['vesak']), events, day) > .3
    assert engine.demand_for(tagged(['holidays']), events, day) > .3
    assert engine.demand_for(tagged(['christmas']), events, day) == .3


@pytest.mark.parametrize('day,expected', [
    (date(2026, 11, 25), .25),
    (date(2026, 12, 12), .25 * (1 + .8 * 17 / 30)),
    (date(2026, 12, 25), .25 * 1.8),
    (date(2026, 12, 26), .25),
])
def test_default_calendar_uses_eighty_percent_maximum_with_existing_date_weighting(day, expected):
    rows = [{'date': '2026-12-25', 'name': 'Christmas Day'}]
    with patch.object(engine, 'public_holidays', return_value=rows):
        events = engine.seasonal_events(day)
    assert all(event['multiplier'] == 1.8 for event in events)
    christmas = {**tagged(['christmas']), 'expectedDemand': .25}
    assert engine.demand_for(christmas, events, day) == pytest.approx(expected)
    assert engine.demand_for(tagged(['vesak']), events, day) == .3
    # Christmas/festive/year_end calendar aliases must not multiply one another.
    capped = {**christmas, 'expectedDemand': .9}
    assert engine.demand_for(capped, events, day) == pytest.approx(min(1, .9 * expected / .25))


def test_renamed_products_drop_stale_inference_and_reclassification_preserves_base_tags():
    sku = tagged(['christmas'])
    renamed = {**sku, 'name': 'Plain packaging'}
    assert cached_product_tags(renamed) is None
    cleaned = with_product_tags(renamed, None)
    assert cleaned['seasonTags'] == ['general']
    assert 'aiEventTags' not in cleaned
    event = {'name': 'Christmas rush', 'seasonTag': 'christmas', 'multiplier': 3, 'date': '2026-12-25'}
    assert engine.demand_for(renamed, [event], date(2026, 12, 18)) == .3
    with patch('omashu.product_tags.suggest_product_tags', return_value={'tags': [], 'source': 'llm'}):
        refreshed = with_product_tags(renamed, classify_product(renamed))
    assert refreshed['seasonTags'] == ['general'] and refreshed['aiEventTags'] == []
