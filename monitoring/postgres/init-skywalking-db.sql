SELECT 'CREATE DATABASE skywalking'
WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'skywalking')\gexec
