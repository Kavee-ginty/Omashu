import argparse
import os

from dotenv import load_dotenv
from psycopg.types.json import Jsonb

from .auth import provision
from .db import DEMO, build_pool, conflict, migrate, state
from .engine import fit, shortest, station
from .warehouse import change_stock


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("command", choices=("migrate", "create-user", "seed-demo"))
    args = parser.parse_args()
    load_dotenv()
    with build_pool() as pool:
        migrate(pool)
        with pool.connection() as db:
            if args.command == "create-user":
                user = provision(db, os.environ["OMASHU_USERNAME"], os.environ["OMASHU_PASSWORD"], os.environ["OMASHU_ROLE"])
                print(f"Created {user['role']} {user['username']} ({user['id']}).")
            elif args.command == "seed-demo":
                layout = state(db, lock=True)["layout"]
                if db.execute("SELECT 1 FROM skus LIMIT 1").fetchone():
                    conflict("WAREHOUSE_NOT_EMPTY", "Demo seeding requires an empty SKU catalog.")
                routes = shortest(layout, station(layout, "receiving"))[0]
                dispatch_routes = shortest(layout, station(layout, "dispatch"))[0]
                occupied, placed = {}, 0
                for index, sku in enumerate(DEMO["skus"]):
                    db.execute("INSERT INTO skus (id,item) VALUES (%s,%s)", (sku["id"], Jsonb(sku)))
                    quantity = 4 + index % 7
                    choices = [b for b in layout["bins"] if b["status"] == "OPEN" and fit(sku, b)
                               and b["accessNodeId"] in routes and b["accessNodeId"] in dispatch_routes
                               and occupied.get(b["id"], 0) + quantity <= b["maxCapacityUnits"]]
                    if choices:
                        bin_id = choices[index % len(choices)]["id"]
                        change_stock(db, sku["id"], bin_id, quantity)
                        occupied[bin_id] = occupied.get(bin_id, 0) + quantity
                        placed += 1
                print(f"Seeded {len(DEMO['skus'])} synthetic SKUs and {placed} stock records.")
            else:
                print("Omashu database is initialized.")


if __name__ == "__main__":
    main()

