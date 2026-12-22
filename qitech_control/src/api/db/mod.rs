use std::sync::Arc;
use std::time::Duration;
use std::time::Instant;

use clickhouse::inserter::Inserter;
use qitech_framework::MachineSchema;
use qitech_framework::RuntimeInitEvent;
use qitech_framework::RuntimeReport;
use qitech_framework_hub::Listener;
use tokio::sync::mpsc;

pub mod journal;
mod tables;

/// A stalled ClickHouse must not block the writer for good.
const DB_TIMEOUT: Duration = Duration::from_secs(10);
/// Pause after an error before the next attempt.
const RETRY_DELAY: Duration = Duration::from_secs(5);
/// Rows kept for the next attempt where losing one matters (see [`Writer::keeping_rows`]).
const MAX_UNSAVED_ROWS: usize = 10_000;
/// The journal is copied into ClickHouse, so dropped reports are not logged one by one.
const DROP_WARNING_INTERVAL: Duration = Duration::from_secs(10);

pub struct ClickhouseWriter {
    tx: mpsc::Sender<Arc<RuntimeReport>>,
    /// Reports dropped since the last warning.
    dropped: u64,
    last_drop_warning: Option<Instant>,
}

impl ClickhouseWriter {
    pub async fn new(client: clickhouse::Client) -> Self {
        let (tx, rx) = mpsc::channel(64);

        let task = Task {
            rx,
            ins_machine_config_property_records: Writer::new(
                &client,
                tables::machine_config_property_records::TABLE_NAME,
            )
            .keeping_rows(),
            ins_machine_state_property_records: Writer::new(
                &client,
                tables::machine_state_property_records::TABLE_NAME,
            )
            .keeping_rows(),
            ins_machine_measurements: Writer::new(
                &client,
                tables::machine_measurements::TABLE_NAME,
            ),
            ins_machine_events: Writer::new(&client, tables::machine_events::TABLE_NAME),
        };

        tokio::spawn(task.start());

        Self {
            tx,
            dropped: 0,
            last_drop_warning: None,
        }
    }
}

impl Listener for ClickhouseWriter {
    fn on_schema_sync(&mut self, schema: &MachineSchema) {
        _ = schema;
    }

    fn on_init_event_received(&mut self, event: &RuntimeInitEvent) {
        _ = event;
    }

    fn on_report_received(&mut self, report: &RuntimeReport) {
        match self.tx.try_send(Arc::new(report.clone())) {
            Ok(()) => {}
            Err(mpsc::error::TrySendError::Full(_)) => {
                self.dropped += 1;
                if self
                    .last_drop_warning
                    .is_none_or(|at| at.elapsed() >= DROP_WARNING_INTERVAL)
                {
                    tracing::warn!(
                        dropped = self.dropped,
                        "ClickHouse writer is behind, dropping runtime reports"
                    );
                    self.dropped = 0;
                    self.last_drop_warning = Some(Instant::now());
                }
            }
            Err(mpsc::error::TrySendError::Closed(_)) => {
                tracing::error!("ClickHouse writer task stopped, dropping a runtime report");
            }
        }
    }
}

/// An inserter that survives ClickHouse errors (restart, overload, dropped connection):
/// on an error it logs, drops the rows it buffered (at most one period) and continues with
/// a fresh inserter after [`RETRY_DELAY`], instead of stopping the recording for good.
struct Writer<T: clickhouse::Row> {
    client: clickhouse::Client,
    table: &'static str,
    inserter: Inserter<T>,
    failing: bool,
    /// Set after an error: no attempt before this time.
    retry_at: Option<Instant>,
    keep_rows: bool,
    /// With `keep_rows`: the rows ClickHouse has not confirmed yet.
    unsaved: Vec<T>,
}

impl<T: clickhouse::RowOwned + clickhouse::RowWrite> Writer<T> {
    fn new(client: &clickhouse::Client, table: &'static str) -> Self {
        Self {
            client: client.clone(),
            table,
            inserter: Self::inserter(client, table),
            failing: false,
            retry_at: None,
            keep_rows: false,
            unsaved: Vec::new(),
        }
    }

    /// Writes rows again after an error, up to [`MAX_UNSAVED_ROWS`]. For records that are sent
    /// only once: the machines register their properties at startup, usually before ClickHouse
    /// is up and migrated.
    fn keeping_rows(mut self) -> Self {
        self.keep_rows = true;
        self
    }

    fn inserter(client: &clickhouse::Client, table: &str) -> Inserter<T> {
        client
            .inserter::<T>(table)
            .with_period(Some(Duration::from_secs_f64(2.5)))
            .with_max_rows(10_000)
    }

    fn fail(&mut self, error: clickhouse::error::Error) {
        // log once per outage, not for every report
        if !self.failing {
            tracing::error!(table = self.table, %error, "ClickHouse insert failed, retrying");
        }
        self.failing = true;
        self.retry_at = Some(Instant::now() + RETRY_DELAY);
        self.inserter = Self::inserter(&self.client, self.table);
    }

    async fn write(&mut self, row: T) {
        if self.retry_at.is_none()
            && let Err(e) = Self::insert(&mut self.inserter, &row).await
        {
            self.fail(e);
        }
        if self.keep_rows && self.unsaved.len() < MAX_UNSAVED_ROWS {
            self.unsaved.push(row);
        }
    }

    async fn commit(&mut self) {
        if let Some(retry_at) = self.retry_at {
            if Instant::now() < retry_at {
                return;
            }
            self.retry_at = None;
            for row in &self.unsaved {
                if let Err(e) = Self::insert(&mut self.inserter, row).await {
                    self.fail(e);
                    return;
                }
            }
        }

        match with_timeout(self.inserter.commit()).await {
            Ok(quantities) => {
                if quantities.rows != 0 {
                    self.unsaved.clear();
                    if self.failing {
                        tracing::info!(table = self.table, "ClickHouse inserts work again");
                        self.failing = false;
                    }
                    tracing::debug!(table = self.table, ?quantities, "committed");
                }
            }
            Err(e) => self.fail(e),
        }
    }

    async fn insert(inserter: &mut Inserter<T>, row: &T) -> clickhouse::error::Result<()> {
        with_timeout(inserter.write(row)).await
    }
}

/// The inserter's own timeouts do not cover the table lookup before the first row.
async fn with_timeout<R>(
    operation: impl Future<Output = clickhouse::error::Result<R>>,
) -> clickhouse::error::Result<R> {
    tokio::time::timeout(DB_TIMEOUT, operation)
        .await
        .unwrap_or(Err(clickhouse::error::Error::TimedOut))
}

struct Task {
    rx: mpsc::Receiver<Arc<RuntimeReport>>,
    ins_machine_config_property_records: Writer<tables::machine_config_property_records::Row>,
    ins_machine_state_property_records: Writer<tables::machine_state_property_records::Row>,
    ins_machine_measurements: Writer<tables::machine_measurements::Row>,
    ins_machine_events: Writer<tables::machine_events::Row>,
}

impl Task {
    pub async fn start(mut self) {
        loop {
            let Some(report) = self.rx.recv().await else {
                tracing::warn!("Task died");
                return;
            };

            // --- config property ---
            for record in &report.machines.config_property_records {
                let row =
                    match tables::machine_config_property_records::Row::try_from(record.clone()) {
                        Ok(row) => row,
                        Err(e) => {
                            tracing::error!(path = %record.path, "skipping config record: {e}");
                            continue;
                        }
                    };
                self.ins_machine_config_property_records.write(row).await;
            }
            self.ins_machine_config_property_records.commit().await;

            // --- state property ---
            for record in &report.machines.state_property_records {
                let row =
                    match tables::machine_state_property_records::Row::try_from(record.clone()) {
                        Ok(row) => row,
                        Err(e) => {
                            tracing::error!(path = %record.path, "skipping state record: {e}");
                            continue;
                        }
                    };
                self.ins_machine_state_property_records.write(row).await;
            }
            self.ins_machine_state_property_records.commit().await;

            // --- measurements ---
            for snapshot in &report.machines.measurement_snapshots {
                let row = tables::machine_measurements::Row {
                    timestamp: report.timestamp,
                    identity: snapshot.machine.to_u64(),
                    name: snapshot.path.clone(),
                    value: snapshot.value,
                };
                self.ins_machine_measurements.write(row).await;
            }
            self.ins_machine_measurements.commit().await;

            // --- events ---
            for record in &report.machines.event_records {
                let row = tables::machine_events::Row {
                    timestamp: record.timestamp,
                    identity: record.machine.to_u64(),
                    name: record.path.clone(),
                    data: record.event.clone(),
                };
                self.ins_machine_events.write(row).await;
            }
            self.ins_machine_events.commit().await;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tables::machine_config_property_records as config_records;

    fn row() -> config_records::Row {
        config_records::Row {
            timestamp: chrono::Utc::now(),
            identity: 1,
            name: "screw.target_rpm".into(),
            event_type: 1,
            event_data: r#"{"Registered":{"default":{"float":30.0}}}"#.into(),
        }
    }

    fn unreachable_client() -> clickhouse::Client {
        clickhouse::Client::default().with_url("http://127.0.0.1:1")
    }

    #[tokio::test]
    async fn keeps_rows_and_pauses_while_clickhouse_is_down() {
        let mut writer =
            Writer::new(&unreachable_client(), config_records::TABLE_NAME).keeping_rows();
        writer.write(row()).await;
        let retry_at = writer.retry_at.expect("the write failed");
        writer.write(row()).await;
        writer.commit().await;
        assert_eq!(
            writer.retry_at,
            Some(retry_at),
            "no attempt during the pause"
        );
        assert_eq!(writer.unsaved.len(), 2);
    }

    /// `CLICKHOUSE_URL=http://localhost:18123 cargo test -p qitech_control -- --ignored --test-threads=1`
    #[tokio::test]
    #[ignore = "needs a ClickHouse at CLICKHOUSE_URL"]
    async fn writes_kept_rows_once_clickhouse_is_back() {
        let client = crate::test_db().await;
        let mut writer =
            Writer::new(&unreachable_client(), config_records::TABLE_NAME).keeping_rows();
        writer.write(row()).await;

        writer.client = client.clone();
        writer.inserter = Writer::inserter(&client, config_records::TABLE_NAME);
        writer.retry_at = Some(Instant::now());
        writer.commit().await;
        tokio::time::sleep(Duration::from_secs(3)).await;
        writer.commit().await;

        assert!(writer.unsaved.is_empty());
        let count: u64 = client
            .query("SELECT count() FROM machine_config_property_records")
            .fetch_one()
            .await
            .unwrap();
        assert_eq!(count, 1);
    }
}
