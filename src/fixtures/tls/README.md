# Test certificates (test only)

Made once for the tests with OpenSSL (scripts/make-test-certs.sh): a test root
CA and leaves for `localhost` / `127.0.0.1` that the tests serve on 127.0.0.1
to see what the probe makes of each. Their keys protect nothing: they are here
so the tests run the same on Linux, macOS and Windows without OpenSSL.

| File | What it is |
|---|---|
| `ca.pem` | Kiosko Test Root CA, 2026–2046 (its key is not kept) |
| `good.*` | localhost, signed by the CA, 2026–2046 |
| `soon.*` | localhost, signed by the CA, expires 2027-01-01 (the tests move the clock) |
| `expired.*` | localhost, signed by the CA, 2020–2021 |
| `wronghost.*` | other.example, signed by the CA |
| `chained.*`, `inter.pem` | localhost, signed by an intermediate that expired in 2021 |
| `self.*` | localhost, self-signed |
