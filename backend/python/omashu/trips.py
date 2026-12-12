def cart_trip_groups(carts, items_by_cart, skus, capacities):
    """FIFO, bounded trips; different handling units never share a consolidated load."""
    groups = []
    for cart in carts:
        items = items_by_cart[cart['id']]
        units = sum(item['quantity'] for item in items)
        if not units:
            continue
        capacity = capacities.get(cart['manifest_id'])
        if capacity is not None and units > capacity:
            continue
        handling = {skus.get(item['sku_id'], {}).get('handlingUnit') for item in items}
        group = next((g for g in groups if capacity is not None
            and len(handling) == 1 and None not in handling
            and g['manifestId'] == cart['manifest_id'] and g['handling'] == handling
            and g['units'] + units <= capacity), None)
        if group is None:
            group = {'manifestId': cart['manifest_id'], 'capacity': capacity,
                     'handling': handling, 'units': 0, 'carts': [], 'items': []}
            groups.append(group)
        group['carts'].append(cart)
        group['items'].extend(items)
        group['units'] += units
    return groups
