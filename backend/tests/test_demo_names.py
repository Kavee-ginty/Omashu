from omashu.demo_names import refresh, replacements


def test_demo_rename_only_updates_known_names_with_parameterized_queries():
    class DB:
        calls = []
        rowcount = 1
        def execute(self, sql, params):
            self.calls.append((sql, params))
            return self
    db = DB()
    assert refresh(db) == 22
    assert len({r[0] for r in replacements()}) == 22
    for sql, params in db.calls:
        assert "WHERE id = %s AND item->>'name' = %s" in sql
        assert 'inventory' not in sql and 'tasks' not in sql
        assert len(params) == 3
