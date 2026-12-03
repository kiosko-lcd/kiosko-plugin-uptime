// Answers, but only after 2.5 s: a slow service (scripts/e2e.sh).
import { createServer } from 'node:http';
createServer((_req, res) => setTimeout(() => res.end('slow'), 2500)).listen(8090);
