// Padrões para rodar fora do container contra o MySQL do compose (127.0.0.1:3307).
process.env['NODE_ENV'] ??= 'test';
process.env['DB_HOST'] ??= '127.0.0.1';
process.env['DB_PORT'] ??= '3307';
process.env['DB_USER'] ??= 'lexvita';
process.env['DB_PASSWORD'] ??= 'dev-only-db-password';
process.env['DB_NAME'] ??= 'lexvita';
process.env['WEBHOOK_SECRET'] ??= 'dev-only-test-webhook-secret-0123456789abc';
process.env['AUDIT_PEPPER'] ??= 'dev-only-test-pepper-0123456789';
process.env['RATE_LIMIT_PER_MINUTE'] ??= '10';
