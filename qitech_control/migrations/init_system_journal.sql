-- The whole systemd journal (every unit and the kernel), copied in by api/db/journal.rs,
-- so the logs of the last 30 days outlive journal rotation and export with the data.
CREATE TABLE IF NOT EXISTS control_hub.system_journal(
    timestamp  DateTime64(6, 'UTC') CODEC(DoubleDelta, ZSTD(1)),
    boot_id    LowCardinality(String),
    -- syslog priority: 0 emergency ... 3 error, 4 warning, 6 info, 7 debug
    priority   UInt8,
    unit       LowCardinality(String),
    identifier LowCardinality(String),
    pid        UInt32,
    message    String CODEC(ZSTD(3)),
    -- journalctl resumes after the newest stored cursor when the server restarts
    cursor     String CODEC(ZSTD(3))
)

ENGINE = MergeTree

PARTITION BY toYYYYMMDD(timestamp)

ORDER BY timestamp

TTL timestamp + INTERVAL 30 DAY
