#!/usr/bin/env python3
"""
Restores Firestore composite indexes, single-field index overrides, and optional TTL policies
from `gcloud firestore indexes ... --format=json` snapshots after recreating a (default) database
in a new region.

Usage:
  python3 migration/restoreFirestoreIndexes.py \
    --project=alldonestaging \
    --composite-file=staging-indexes-composite.json \
    --fields-file=staging-indexes-fields.json \
    [--ttl=taskStatisticsEvents:expiresAt]
"""

import argparse
import concurrent.futures
import json
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request


def get_token():
    return subprocess.check_output(["gcloud", "auth", "print-access-token"]).decode().strip()


def api_call(method, url, token, project, body=None, max_retries=5):
    data = json.dumps(body).encode() if body is not None else None
    for attempt in range(max_retries + 1):
        req = urllib.request.Request(
            url,
            data=data,
            method=method,
            headers={
                "Authorization": f"Bearer {token}",
                "Content-Type": "application/json",
                "X-Goog-User-Project": project,
            },
        )
        try:
            with urllib.request.urlopen(req, timeout=60) as resp:
                return resp.status, json.loads(resp.read().decode() or "{}")
        except urllib.error.HTTPError as e:
            err_body = e.read().decode()
            # 409 ALREADY_EXISTS is idempotent; 409 ABORTED / 429 / 5xx should retry with backoff.
            if e.code == 409 and "ALREADY_EXISTS" in err_body:
                return 409, err_body
            if e.code in (409, 429, 500, 503) and attempt < max_retries:
                time.sleep(1.5 * (attempt + 1))
                continue
            return e.code, err_body


def restore_composite_indexes(project, composite_file, token):
    indexes = json.load(open(composite_file))
    print(f"Restoring {len(indexes)} composite indexes on {project}...")

    def create_one(idx):
        name = idx["name"]
        cg = name.split("/collectionGroups/")[1].split("/indexes/")[0]
        cg_enc = urllib.parse.quote(cg, safe="")
        url = f"https://firestore.googleapis.com/v1/projects/{project}/databases/(default)/collectionGroups/{cg_enc}/indexes"
        payload = {
            "queryScope": idx.get("queryScope", "COLLECTION"),
            "fields": idx["fields"],
        }
        code, body = api_call("POST", url, token, project, payload)
        return cg, code, body

    created, existed, failed = 0, 0, []
    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as ex:
        for cg, code, body in ex.map(create_one, indexes):
            if code in (200, 201, 202):
                created += 1
            elif code == 409 and "ALREADY_EXISTS" in str(body):
                existed += 1
            else:
                failed.append((cg, code, str(body)[:220]))

    print(f"Composite indexes: {created} created, {existed} already existed, {len(failed)} failed")
    for f in failed[:15]:
        print("  FAIL composite:", f)
    return len(failed)


def restore_field_overrides(project, fields_file, token):
    fields = json.load(open(fields_file))
    overrides = [f for f in fields if not f["name"].endswith("/collectionGroups/__default__/fields/*")]
    print(f"Restoring {len(overrides)} field index overrides on {project}...")

    def patch_one(f):
        name = f["name"]
        # Replace project in name just in case
        suffix = name.split("/databases/(default)/")[1]
        parts = suffix.split("/")
        # collectionGroups/<cg>/fields/<fp>
        cg_enc = urllib.parse.quote(parts[1], safe="")
        fp_enc = urllib.parse.quote(parts[3], safe="")
        url = (
            f"https://firestore.googleapis.com/v1/projects/{project}/databases/(default)"
            f"/collectionGroups/{cg_enc}/fields/{fp_enc}?updateMask=indexConfig"
        )
        raw_indexes = (f.get("indexConfig") or {}).get("indexes") or []
        cleaned = []
        for idx in raw_indexes:
            cleaned.append(
                {
                    "queryScope": idx.get("queryScope", "COLLECTION"),
                    "fields": idx["fields"],
                }
            )
        payload = {"indexConfig": {"indexes": cleaned}}
        code, body = api_call("PATCH", url, token, project, payload)
        return suffix, code, body

    ok, failed = 0, []
    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as ex:
        for suffix, code, body in ex.map(patch_one, overrides):
            if code in (200, 201, 202):
                ok += 1
            else:
                failed.append((suffix, code, str(body)[:220]))

    print(f"Field overrides: {ok} applied, {len(failed)} failed")
    for f in failed[:15]:
        print("  FAIL field:", f)
    return len(failed)


def enable_ttls(project, ttls, token):
    failed = 0
    for spec in ttls:
        cg, fp = spec.split(":", 1)
        cg_enc = urllib.parse.quote(cg, safe="")
        fp_enc = urllib.parse.quote(fp, safe="")
        url = (
            f"https://firestore.googleapis.com/v1/projects/{project}/databases/(default)"
            f"/collectionGroups/{cg_enc}/fields/{fp_enc}?updateMask=ttlConfig"
        )
        code, body = api_call("PATCH", url, token, project, {"ttlConfig": {}})
        if code in (200, 201, 202):
            print(f"TTL enabled: {cg}.{fp}")
        else:
            print(f"FAIL TTL {cg}.{fp}: {code} {str(body)[:220]}")
            failed += 1
    return failed


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--project", required=True)
    parser.add_argument("--composite-file", required=True)
    parser.add_argument("--fields-file", required=True)
    parser.add_argument("--ttl", action="append", default=[])
    args = parser.parse_args()

    token = get_token()
    failures = 0
    failures += restore_composite_indexes(args.project, args.composite_file, token)
    failures += restore_field_overrides(args.project, args.fields_file, token)
    if args.ttl:
        failures += enable_ttls(args.project, args.ttl, token)
    if failures:
        sys.exit(1)


if __name__ == "__main__":
    main()
