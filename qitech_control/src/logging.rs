//! Log output of the API server.
//!
//! Under systemd, stdout is the journal, which takes a leading `<N>` as the line's syslog
//! priority. Without it every line, errors and panics included, lands as `info` in the
//! journal and in the `system_journal` table. A panic is logged as one error line (its
//! location and message) before the default hook prints the backtrace.

use std::fmt;

use tracing::Event;
use tracing::Level;
use tracing::Subscriber;
use tracing_subscriber::fmt::FmtContext;
use tracing_subscriber::fmt::FormatEvent;
use tracing_subscriber::fmt::FormatFields;
use tracing_subscriber::fmt::format::Writer;
use tracing_subscriber::registry::LookupSpan;

pub fn init() {
    // systemd sets JOURNAL_STREAM when stdout/stderr are connected to the journal
    let to_journal = std::env::var_os("JOURNAL_STREAM").is_some();
    let format = tracing_subscriber::fmt::format()
        .with_target(false)
        .with_ansi(false);
    tracing_subscriber::fmt()
        .with_ansi(false)
        .event_format(JournalPriority {
            inner: format,
            enabled: to_journal,
        })
        .init();

    let default_hook = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        tracing::error!("{}", info.to_string().replace('\n', " "));
        default_hook(info);
    }));
}

/// Syslog priority of a tracing level, as journald reads it from a `<N>` prefix.
fn syslog_priority(level: &Level) -> u8 {
    match *level {
        Level::ERROR => 3,
        Level::WARN => 4,
        Level::INFO => 6,
        Level::DEBUG | Level::TRACE => 7,
    }
}

/// Prefixes each event with its syslog priority when `enabled`.
struct JournalPriority<F> {
    inner: F,
    enabled: bool,
}

impl<S, N, F> FormatEvent<S, N> for JournalPriority<F>
where
    S: Subscriber + for<'a> LookupSpan<'a>,
    N: for<'a> FormatFields<'a> + 'static,
    F: FormatEvent<S, N>,
{
    fn format_event(
        &self,
        ctx: &FmtContext<'_, S, N>,
        mut writer: Writer<'_>,
        event: &Event<'_>,
    ) -> fmt::Result {
        if self.enabled {
            write!(writer, "<{}>", syslog_priority(event.metadata().level()))?;
        }
        self.inner.format_event(ctx, writer, event)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn levels_map_to_syslog_priorities() {
        assert_eq!(syslog_priority(&Level::ERROR), 3);
        assert_eq!(syslog_priority(&Level::WARN), 4);
        assert_eq!(syslog_priority(&Level::INFO), 6);
        assert_eq!(syslog_priority(&Level::DEBUG), 7);
    }
}
