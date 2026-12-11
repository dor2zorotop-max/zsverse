"""Stage and verify workspace_assets in a dedicated private Tencent COS bucket.

Run on a controlled operator host with psycopg[binary] and cos-python-sdk-v5.
Use the application's DATABASE_URL and dedicated ZSVERSE_COS_BUCKET, _REGION,
_SECRET_ID, _SECRET_KEY and optional _TOKEN. Source rows remain authoritative.
"""
import argparse
import hashlib
import os
import re
import sys
from contextlib import closing
from pathlib import Path
from uuid import UUID


def object_key(owner, asset, digest):
    return f"zsverse/private-assets/v1/{UUID(str(owner))}/{UUID(str(asset))}/{digest}"


class CosObjects:
    def __init__(self):
        from qcloud_cos import CosConfig, CosS3Client
        self.bucket = os.environ["ZSVERSE_COS_BUCKET"]
        region = os.environ["ZSVERSE_COS_REGION"]
        if not re.fullmatch(r"[a-z0-9-]+-[0-9]+", self.bucket) or not re.fullmatch(r"[a-z]+-[a-z0-9-]+", region):
            raise ValueError("Invalid COS configuration")
        self.client = CosS3Client(CosConfig(
            Region=region, Scheme="https", SecretId=os.environ["ZSVERSE_COS_SECRET_ID"],
            SecretKey=os.environ["ZSVERSE_COS_SECRET_KEY"], Token=os.environ.get("ZSVERSE_COS_TOKEN")))

    def read(self, key, limit):
        from qcloud_cos.cos_exception import CosServiceError
        try:
            obj = self.client.get_object(Bucket=self.bucket, Key=key)
        except CosServiceError as error:
            if error.get_status_code() == 404 and error.get_error_code() == "NoSuchKey":
                return None
            raise
        with closing(obj["Body"].get_raw_stream()) as stream:
            return stream.read(limit+1)

    def put(self, key, data, media_type):
        from qcloud_cos.cos_exception import CosServiceError
        try:
            self.client.put_object(Bucket=self.bucket, Key=key, Body=data, ContentType=media_type,
                                   ACL="private", ForbidOverwrite="true", EnableMD5=True)
        except CosServiceError as error:
            if error.get_status_code() not in (409, 412):
                raise
            # A concurrent invocation may already have staged this content.


def migrate(rows, store, action, recovery=None):
    count = total = 0
    for owner, asset, media_type, source in rows:
        source = bytes(source)
        digest = hashlib.sha256(source).hexdigest()
        key = object_key(owner, asset, digest)
        copied = store.read(key, len(source))
        if copied is None and action == "stage":
            store.put(key, source, media_type)
            copied = store.read(key, len(source))
        if copied != source:
            raise ValueError("Missing or mismatched object; source preserved")
        if action == "restore":
            directory = recovery / str(UUID(str(owner))) / str(UUID(str(asset)))
            target = directory / digest
            if target.resolve() != target:
                raise ValueError("Redirected recovery path")
            directory.mkdir(parents=True, exist_ok=True, mode=0o700)
            if target.exists():
                if target.read_bytes() != source:
                    raise ValueError("Existing recovery file differs")
            else:
                # Install only a complete file. A crash leaves an identifiable partial copy.
                from tempfile import NamedTemporaryFile
                with NamedTemporaryFile(dir=directory, prefix=".partial-", delete=False) as output:
                    output.write(copied)
                    output.flush()
                    os.fsync(output.fileno())
                if os.name == "nt":
                    os.rename(output.name, target)
                else:
                    os.link(output.name, target)
                    Path(output.name).unlink()
        count += 1
        total += len(source)
    return count, total


def main():
    import logging
    import psycopg
    logging.getLogger("qcloud_cos").setLevel(logging.ERROR)
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["stage", "verify", "restore"])
    parser.add_argument("--recovery", type=Path, help="Existing operator-private recovery directory")
    args = parser.parse_args()
    os.umask(0o077)
    if args.action == "restore" and (not args.recovery or not args.recovery.is_dir()):
        parser.error("restore requires an existing private --recovery directory")
    root = args.recovery.resolve() if args.recovery else None
    store = CosObjects()
    with psycopg.connect(os.environ["DATABASE_URL"]) as conn:
        conn.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
        name, marker = conn.execute("SELECT datname,shobj_description(oid,'pg_database') "
                                    "FROM pg_database WHERE datname=current_database()").fetchone()
        if (name,marker) != ("xianyu_credits","XIANYU_PRODUCTION"):
            raise ValueError("Wrong database")
        with conn.cursor(name="zsverse_private_asset_copy") as rows:
            rows.itersize = 1
            rows.execute("SELECT user_id,id,content_type,bytes FROM workspace_assets ORDER BY user_id,id")
            count, total = migrate(rows, store, args.action, root)
    print(f"{args.action}: verified {count} objects, {total} bytes")


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        # SDK exceptions may contain signed URLs, headers or database connection information.
        sys.exit("Private asset migration stopped: " + type(error).__name__)
