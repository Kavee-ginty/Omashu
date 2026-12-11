"""Explicit one-time refresh of known demo labels; never change identifiers or quantities."""
import json
import os

PRODUCT_NAMES = ['White cotton T-shirt', 'Blue polo shirt', 'Grey sweatshirt', 'Black denim jeans', 'Navy winter jacket', 'Cotton bedding set', 'White ankle socks', 'Striped cotton shirt', 'Black sports leggings', 'Beige chino trousers', 'Fleece blanket', 'Cotton bath towel set', 'Wool beanie', 'Canvas shopping bag', 'Kids cotton pyjamas', 'Red cotton hoodie', 'Quilted bedspread', 'Curtain panel set', 'Cotton face towel', 'Denim apron']


def replacements():
    return [(f'LIVE-20261209-A-SKU-{i:02}', f'Synthetic truck parcel {i:02}', name)
            for i, name in enumerate(PRODUCT_NAMES)] + [
        ('SKU-SAMPLE-001', 'Sample Warehouse Item', 'Cotton fabric cartons'),
        ('test-2', 'test-product', 'Denim fabric pallets'),
    ]


def refresh(db):
    changed = 0
    for sku_id, old_name, name in replacements():
        changed += db.execute(
            "UPDATE skus SET item = jsonb_set(item, '{name}', %s::jsonb) "
            "WHERE id = %s AND item->>'name' = %s",
            (json.dumps(name), sku_id, old_name),
        ).rowcount
    return changed


if __name__ == '__main__':
    import psycopg
    with psycopg.connect(os.environ['DATABASE_URL']) as db:
        print(json.dumps({'renamedProducts': refresh(db)}))
