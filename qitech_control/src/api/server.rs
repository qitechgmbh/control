use std::time::Duration;

use qitech_framework::MachineInstanceIdentification;
use qitech_framework_hub::Actor;
use qitech_framework_hub::ActorContext;
use tokio::net::TcpListener;
use tokio::sync::mpsc;
use tokio::sync::watch;
use tower_http::cors::CorsLayer;

use crate::api::legacy::LegacyApiState;
use crate::api::legacy::LegacySharedState;
use crate::api::legacy::init_socket_io;
use crate::api::legacy::v1;
use crate::api::legacy::v2;
use crate::api::types::SharedState;

const RUNTIME_LOST_FLUSH_DELAY: Duration = Duration::from_millis(200);

pub struct Server {
    state: SharedState,
    state_legacy: LegacySharedState,
    machines_dirty_tx: mpsc::Sender<MachineInstanceIdentification>,
    runtime_lost_rx: watch::Receiver<bool>,
}

impl Server {
    pub fn new(
        state: SharedState,
        state_legacy: LegacySharedState,
        machines_dirty_tx: mpsc::Sender<MachineInstanceIdentification>,
        runtime_lost_rx: watch::Receiver<bool>,
    ) -> Self {
        Self {
            state,
            state_legacy,
            machines_dirty_tx,
            runtime_lost_rx,
        }
    }
}

/// Waits until runtime loss is signaled on `rx`, then sleeps `flush_delay` so Socket.IO can flush.
pub(crate) async fn wait_for_runtime_loss(mut rx: watch::Receiver<bool>, flush_delay: Duration) {
    while !*rx.borrow_and_update() {
        if rx.changed().await.is_err() {
            return;
        }
    }
    tokio::time::sleep(flush_delay).await;
}

/// Serves `router` on `listener` until runtime loss triggers shutdown after `flush_delay`.
///
/// Uses `tokio::select!` rather than `with_graceful_shutdown` alone so long-lived Socket.IO
/// connections do not hold the process open past the flush window.
pub(crate) async fn serve_until_runtime_loss(
    listener: TcpListener,
    router: axum::Router,
    runtime_lost_rx: watch::Receiver<bool>,
    flush_delay: Duration,
) -> std::io::Result<()> {
    tokio::select! {
        result = axum::serve(listener, router) => result,
        () = wait_for_runtime_loss(runtime_lost_rx, flush_delay) => Ok(()),
    }
}

impl Actor for Server {
    async fn run(self, ctx: ActorContext) {
        let router = axum::Router::new()
            .nest("/api/v1", v1::router())
            .nest("/api/v2", v2::router())
            // .nest("/api/v3", v3::router())
            .layer(init_socket_io(
                self.state.clone(),
                self.state_legacy.clone(),
            ))
            .layer(axum::Extension(self.state_legacy.clone()))
            .layer(CorsLayer::permissive())
            .with_state(LegacyApiState {
                ctx,
                machines_dirty_tx: self.machines_dirty_tx.clone(),
                legacy: self.state_legacy.clone(),
            });

        //.nest("/api/v2", rest_api_router())
        //.layer(socketio_layer)
        //.layer(cors)
        //.layer(trace_layer);

        let listener = TcpListener::bind("0.0.0.0:3001")
            .await
            .expect("Failed to bind to port 3001");

        if let Err(err) = serve_until_runtime_loss(
            listener,
            router,
            self.runtime_lost_rx,
            RUNTIME_LOST_FLUSH_DELAY,
        )
        .await
        {
            tracing::error!(?err, "HTTP/Socket.IO server exited with error");
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::routing::get;
    use tokio::io::AsyncWriteExt;
    use tokio::net::TcpStream;

    #[tokio::test]
    async fn wait_for_runtime_loss_resolves_after_flush_delay() {
        let (tx, rx) = watch::channel(false);
        let handle = tokio::spawn(wait_for_runtime_loss(rx, Duration::from_millis(25)));

        tokio::time::sleep(Duration::from_millis(10)).await;
        assert!(!handle.is_finished());

        tx.send(true).expect("send runtime loss signal");
        tokio::time::timeout(Duration::from_secs(1), handle)
            .await
            .expect("wait_for_runtime_loss timed out")
            .expect("task panicked");
    }

    #[tokio::test]
    async fn serve_until_runtime_loss_exits_promptly_with_open_client() {
        let listener = TcpListener::bind("127.0.0.1:0")
            .await
            .expect("bind ephemeral port");
        let addr = listener.local_addr().expect("local addr");
        let router = axum::Router::new().route("/health", get(|| async { "ok" }));
        let (tx, rx) = watch::channel(false);

        let server_task = tokio::spawn(serve_until_runtime_loss(
            listener,
            router,
            rx,
            Duration::from_millis(40),
        ));

        let mut client = TcpStream::connect(addr).await.expect("connect loopback");
        client
            .write_all(b"GET /health HTTP/1.1\r\nHost: localhost\r\nConnection: keep-alive\r\n\r\n")
            .await
            .expect("write keep-alive request");

        tx.send(true).expect("signal runtime loss");
        let res = tokio::time::timeout(Duration::from_secs(1), server_task)
            .await
            .expect("server did not shut down while keep-alive client was open")
            .expect("server task panicked");
        assert!(res.is_ok());
    }
}
