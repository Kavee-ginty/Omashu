from copy import deepcopy
import hashlib
import json
import re
from unittest.mock import patch

import pytest

from omashu.auth import password_key
from omashu import warehouse
from test_batch_execution import _make_exec_client
from test_intake_and_orders import FakeCursor


@pytest.fixture
def registration(monkeypatch):
    client, db, _, _, supervisor, (worker, _) = _make_exec_client()
    execute = db.execute

    def users(sql, params=(), prepare=True):
        if re.sub(r'\s+', ' ', sql).lower().startswith('insert into app_users (id,username,role,password_hash)'):
            id_, username, role, password_hash = params
            if any(user['username'] == username for user in db.app_users):
                return FakeCursor([], rowcount=0)
            db.app_users.append({'id': id_, 'username': username, 'role': role,
                                 'password_hash': password_hash, 'available': True})
            return FakeCursor([{'id': id_, 'username': username, 'role': role}], rowcount=1)
        return execute(sql, params, prepare=prepare)

    monkeypatch.setattr(db, 'execute', users)
    return client, db, {**supervisor, 'Idempotency-Key': 'register-worker-test'}, worker


def credentials(**extra):
    return {'username': 'floor-new', 'password': 'LocalWorkerPassword2026!', **extra}


def test_supervisor_creates_a_hashed_worker_paused_by_default_without_secret_leaks(registration):
    client, db, headers, _ = registration
    with patch.object(warehouse, 'try_dispatch_queued_work', wraps=warehouse.try_dispatch_queued_work) as dispatch:
        response = client.post('/api/workers', json=credentials(), headers=headers)
    assert response.status_code == 201, response.text
    result = response.json()
    assert result['username'] == 'floor-new' and result['available'] is False
    stored = next(user for user in db.app_users if user['username'] == 'floor-new')
    assert stored['role'] == 'worker' and stored['available'] is False
    scheme, salt, digest = stored['password_hash'].split(':')
    assert scheme == 'scrypt1'
    assert password_key(credentials()['password'], bytes.fromhex(salt)).hex() == digest
    assert credentials()['password'] not in json.dumps(db.idempotency_keys, default=str)
    raw = {**credentials(), 'available': False}
    assert db.idempotency_keys[0]['payload_hash'] != hashlib.sha256(json.dumps(raw, sort_keys=True).encode()).hexdigest()
    assert 'password' not in response.text and 'scrypt1' not in response.text
    assert credentials()['password'] not in json.dumps(db.notifications, default=str)
    dispatch.assert_not_called()
    listed = client.get('/api/workers', headers=headers).json()
    assert any(user['id'] == result['id'] and user['available'] is False for user in listed)


def test_workers_and_unauthenticated_callers_cannot_register_accounts(registration):
    client, db, _, worker = registration
    count = len(db.app_users)
    for headers, status in [({}, 401), ({**worker, 'Idempotency-Key': 'worker-forbidden'}, 403)]:
        response = client.post('/api/workers', json=credentials(), headers=headers)
        assert response.status_code == status, response.text
    assert len(db.app_users) == count


@pytest.mark.parametrize('body', [
    credentials(password='short'), credentials(password='x' * 129),
    credentials(username='Invalid user name'), credentials(username='ab'), credentials(username='FLOOR-NEW'),
    credentials(role='supervisor'),
])
def test_invalid_credentials_or_privilege_escalation_cannot_create_an_account(registration, body):
    client, db, headers, _ = registration
    count = len(db.app_users)
    response = client.post('/api/workers', json=body, headers=headers)
    assert response.status_code == 400, response.text
    assert len(db.app_users) == count
    assert body['password'] not in response.text


def test_registration_retries_once_and_does_not_overwrite_existing_accounts(registration):
    client, db, headers, _ = registration
    first = client.post('/api/workers', json=credentials(), headers=headers)
    assert first.status_code == 201, first.text
    retry = client.post('/api/workers', json=credentials(), headers=headers)
    assert retry.json() == first.json()
    assert sum(user['username'] == 'floor-new' for user in db.app_users) == 1
    before = deepcopy(db.app_users)
    duplicate = client.post('/api/workers', json=credentials(), headers={**headers, 'Idempotency-Key': 'another-request'})
    assert duplicate.status_code == 409 and duplicate.json()['error']['code'] == 'USERNAME_EXISTS'
    assert db.app_users == before
    changed = client.post('/api/workers', json=credentials(password='AnotherWorkerPassword2026!'), headers=headers)
    assert changed.status_code == 409 and changed.json()['error']['code'] == 'IDEMPOTENCY_CONFLICT'
    assert db.app_users == before


def test_explicit_initial_availability_and_later_pause_resume_use_the_existing_queue(registration):
    client, db, headers, _ = registration
    with patch.object(warehouse, 'try_dispatch_queued_work', wraps=warehouse.try_dispatch_queued_work) as dispatch:
        response = client.post('/api/workers', json=credentials(available=True), headers=headers)
        assert response.status_code == 201, response.text
        dispatch.assert_called_once()
    id_ = response.json()['id']
    assert response.json()['available'] is True
    for available in [False, True]:
        updated = client.patch(f'/api/workers/{id_}/availability', json={'available': available}, headers=headers)
        assert updated.status_code == 200, updated.text
        assert updated.json()['available'] is available
    assert not db.inventory and not db.stock_movements


def test_registration_requires_an_idempotency_key(registration):
    client, db, headers, _ = registration
    count = len(db.app_users)
    response = client.post('/api/workers', json=credentials(), headers={'Authorization': headers['Authorization']})
    assert response.status_code == 400
    assert len(db.app_users) == count
