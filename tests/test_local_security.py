import os
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from hercules_analytics.local_security import SecretStore


class SecretStoreTest(unittest.TestCase):
    def test_invalid_references_never_access_the_filesystem(self):
        with TemporaryDirectory() as temporary:
            directory = Path(temporary) / "credentials"
            store = SecretStore(directory)
            for ref in ("../sibling", "C:/elsewhere", "bad", None):
                with self.subTest(ref=ref):
                    with self.assertRaisesRegex(ValueError, "credential reference"):
                        store.load(ref)
                    with self.assertRaisesRegex(ValueError, "credential reference"):
                        store.delete(ref)
            self.assertFalse(directory.exists())

    @unittest.skipUnless(os.name == "nt", "requires Windows DPAPI")
    def test_current_user_store_round_trip_and_removal(self):
        with TemporaryDirectory() as temporary:
            directory = Path(temporary) / "credentials"
            store = SecretStore(directory)
            secret = "test broker fixture ñ"
            ref = store.save(secret)
            ciphertext_file = directory / f"{ref}.dpapi"
            self.assertRegex(ref, r"^[0-9a-f]{32}$")
            self.assertNotIn(secret.encode(), ciphertext_file.read_bytes())
            self.assertEqual(list(directory.iterdir()), [ciphertext_file])
            self.assertEqual(SecretStore(directory).load(ref), secret)
            with self.assertRaises(OSError):
                ciphertext_file.write_bytes(b"corrupt fixture")
                store.load(ref)
            store.delete(ref)
            store.delete(ref)
            with self.assertRaises(FileNotFoundError):
                store.load(ref)
