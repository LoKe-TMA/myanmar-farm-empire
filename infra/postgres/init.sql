-- Create test database alongside primary development database
SELECT 'CREATE DATABASE myanmar_farm_empire_test'
WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'myanmar_farm_empire_test')\gexec

CREATE EXTENSION IF NOT EXISTS pgcrypto;
