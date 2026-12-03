#!/bin/sh
# Makes src/fixtures/tls (see its README), in a throwaway Alpine container:
#   docker run --rm --network host -v "$PWD/src/fixtures/tls":/out -v "$PWD/scripts/make-test-certs.sh":/mk.sh:ro alpine sh /mk.sh
set -e
apk add -q openssl >/dev/null
openssl version
cd /out
key() { openssl ecparam -name prime256v1 -genkey -noout -out "$1.key"; }
ext() { printf 'basicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature\nextendedKeyUsage=serverAuth\nsubjectAltName=%s\n' "$1" > "$2"; }
caext() { printf 'basicConstraints=critical,CA:TRUE,pathlen:%s\nkeyUsage=critical,keyCertSign,cRLSign\nsubjectKeyIdentifier=hash\n' "$1" > "$2"; }
# Root CA, 2026-2046.
key ca
caext 1 ca.ext
openssl req -new -key ca.key -subj "/O=Kiosko tests/CN=Kiosko Test Root CA" -out ca.csr
openssl x509 -req -in ca.csr -signkey ca.key -extfile ca.ext -not_before 20260101000000Z -not_after 20460101000000Z -out ca.pem
leaf() { # name subject san notBefore notAfter issuer
  key "$1"; ext "$3" "$1.ext"
  openssl req -new -key "$1.key" -subj "/O=Kiosko tests/CN=$2" -out "$1.csr"
  openssl x509 -req -in "$1.csr" -CA "$6.pem" -CAkey "$6.key" -set_serial 0x$(openssl rand -hex 8) -extfile "$1.ext" -not_before "$4" -not_after "$5" -out "$1.pem"
}
leaf good localhost "DNS:localhost,IP:127.0.0.1" 20260101000000Z 20460101000000Z ca
leaf expired localhost "DNS:localhost,IP:127.0.0.1" 20200101000000Z 20210101000000Z ca
leaf soon localhost "DNS:localhost,IP:127.0.0.1" 20260101000000Z 20270101000000Z ca
leaf wronghost other.example "DNS:other.example" 20260101000000Z 20460101000000Z ca
# An intermediate that expired, and a leaf it signed that is still in date.
key inter; caext 0 inter.ext
openssl req -new -key inter.key -subj "/O=Kiosko tests/CN=Kiosko Test Intermediate (expired)" -out inter.csr
openssl x509 -req -in inter.csr -CA ca.pem -CAkey ca.key -set_serial 0x$(openssl rand -hex 8) -extfile inter.ext -not_before 20200101000000Z -not_after 20210101000000Z -out inter.pem
leaf chained localhost "DNS:localhost,IP:127.0.0.1" 20260101000000Z 20460101000000Z inter
cat chained.pem inter.pem > chained-fullchain.pem
# Self-signed, no CA.
key self; ext "DNS:localhost,IP:127.0.0.1" self.ext
openssl req -new -key self.key -subj "/O=Kiosko tests/CN=localhost" -out self.csr
openssl x509 -req -in self.csr -signkey self.key -extfile self.ext -not_before 20260101000000Z -not_after 20460101000000Z -out self.pem
rm -f *.csr *.ext *.srl ca.key inter.key
for f in good expired soon wronghost chained self; do printf '%s: ' $f; openssl x509 -in $f.pem -noout -enddate -issuer | tr '\n' ' '; echo; done
