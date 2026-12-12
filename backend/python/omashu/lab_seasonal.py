"""Declared synthetic cargo and calendar inputs, not learned demand forecasts."""
from collections import Counter
from datetime import timedelta
from .db import Error
from .engine import DEFAULT_SEASONAL_MULTIPLIER

THEMES = ('everyday', 'christmas', 'new_year')
SIZES = ('small', 'standard', 'bulky')


def catalogue():
    names = ('Everyday supplies', 'Christmas gifts', 'New Year celebration supplies')
    return {f'LAB-{61+t*9+s*3+v}': {
        'id': f'LAB-{61+t*9+s*3+v}', 'name': f'{names[t]} - {SIZES[s]} {v+1}',
        'barcode': f'990001{61+t*9+s*3+v:06d}', 'sizeEnvelope': ('S','M','L')[s],
        'theme': theme, 'handlingUnit': 'carton', 'expectedDemand': .3,
        'seasonTags': [f'lab_{theme}'] if t else []}
        for t, theme in enumerate(THEMES) for s in range(3) for v in range(3)}


def validate(config, skus):
    if not config.get('cargo'):
        if config.get('calendar') or config.get('rushManifest'):
            raise Error(400, 'CARGO_REQUIRED', 'Build a lorry load first.')
        return
    counts = {t: {s: 0 for s in SIZES} for t in THEMES}
    for p in config['manifest']:
        sku = skus.get(p['skuId'], {})
        if sku.get('theme') not in THEMES:
            raise Error(400, 'INVALID_CARGO', 'Use cargo-builder items for this delivery.')
        counts[sku['theme']][SIZES[('S','M','L').index(sku['sizeEnvelope'])]] += 1
    if counts != config['cargo']:
        raise Error(400, 'CARGO_MISMATCH', 'Carton quantities must match the lorry manifest.')
    orders = config.get('rushManifest') or []
    pickup=config.get('mode')=='pickup'
    if not orders or len(orders) > (120 if pickup else 12) or Counter(orders) - Counter(p['skuId'] for p in config['manifest']):
        raise Error(400, 'INVALID_RUSH_ORDERS', 'Orders must match the configured cartons and supported order size.')
    if pickup and Counter(orders)!=Counter(p['skuId'] for p in config['manifest']):
        raise Error(400, 'INVALID_PICKUP_ORDERS', 'Pickup orders must include every configured carton exactly once.')


def calendar_events(config, day):
    return [{'date': (day+timedelta(days=e['days'])).isoformat(), 'seasonTag': f'lab_{theme}',
             'multiplier': DEFAULT_SEASONAL_MULTIPLIER, 'theme': theme, 'days': e['days']}
            for theme, e in (config.get('calendar') or {}).items() if e['enabled']]
