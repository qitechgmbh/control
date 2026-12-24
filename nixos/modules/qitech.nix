{
  config,
  lib,
  pkgs,
  ...
}:

# FIXME: bad practice
with lib;

let
  cfg = config.services.qitech;

  # Pure-bash sysfs reader without forks. Reading speed/duplex and the statistics still
  # takes kernel locks and queries the NIC driver, including the EtherCAT NIC.
  nicStatsScript = pkgs.writeShellScript "qitech-log-nic-stats" ''
    read_val() {
      local out="$1" path="$2" v=""
      if [ -r "$path" ]; then
        IFS= read -r v < "$path" 2>/dev/null || v="n/a"
      else
        v="n/a"
      fi
      printf -v "$out" '%s' "''${v:-n/a}"
    }

    for dev in /sys/class/net/*; do
      [ -d "$dev" ] || continue
      iface="''${dev##*/}"
      [ "$iface" = "lo" ] && continue

      stats="$dev/statistics"
      read_val operstate "$dev/operstate"
      read_val carrier "$dev/carrier"
      read_val carrier_changes "$dev/carrier_changes"
      read_val speed "$dev/speed"
      read_val duplex "$dev/duplex"
      read_val rx_packets "$stats/rx_packets"
      read_val tx_packets "$stats/tx_packets"
      read_val rx_errors "$stats/rx_errors"
      read_val tx_errors "$stats/tx_errors"
      read_val rx_dropped "$stats/rx_dropped"
      read_val tx_dropped "$stats/tx_dropped"
      read_val rx_crc_errors "$stats/rx_crc_errors"
      read_val rx_frame_errors "$stats/rx_frame_errors"
      read_val rx_fifo_errors "$stats/rx_fifo_errors"
      read_val rx_missed_errors "$stats/rx_missed_errors"
      read_val tx_carrier_errors "$stats/tx_carrier_errors"

      printf '[nic-stats] %s: operstate=%s carrier=%s carrier_changes=%s speed=%s duplex=%s rx_packets=%s tx_packets=%s rx_errors=%s tx_errors=%s rx_dropped=%s tx_dropped=%s rx_crc_errors=%s rx_frame_errors=%s rx_fifo_errors=%s rx_missed_errors=%s tx_carrier_errors=%s\n' \
        "$iface" "$operstate" "$carrier" "$carrier_changes" "$speed" "$duplex" \
        "$rx_packets" "$tx_packets" "$rx_errors" "$tx_errors" "$rx_dropped" "$tx_dropped" \
        "$rx_crc_errors" "$rx_frame_errors" "$rx_fifo_errors" "$rx_missed_errors" "$tx_carrier_errors"
    done
  '';
in
{
  options.services.qitech = {
    enable = mkEnableOption "QiTech Control";

    openFirewall = mkOption {
      type = types.bool;
      default = false;
      description = "Whether to open ports in the firewall for the QiTech server";
    };

    user = mkOption {
      type = types.str;
      default = "qitech-service";
      description = "User account under which the service runs";
    };

    group = mkOption {
      type = types.str;
      default = "qitech-service";
      description = "Group under which the service runs";
    };

    package = mkOption {
      type = types.package;
      default = pkgs.qitech-control-server or null;
      description = "The QiTech server package to use";
    };
  };

  config = mkIf cfg.enable {
    assertions = [
      {
        assertion = cfg.package != null;
        message = "No QiTech server package available. Please add it to your pkgs or explicitly set services.qitech.package.";
      }
    ];

    networking.firewall = mkIf cfg.openFirewall { allowedTCPPorts = [ 443 ]; };

    users.users.${cfg.user} = {
      isSystemUser = true;
      group = cfg.group;
      description = "QiTech service user";
      extraGroups = [
        "realtime"
        "plugdev"
        "dialout"
        "uucp"
      ];
    };

    users.groups.${cfg.group} = { };

    # Install the Electron app system-wide
    environment.systemPackages = [ pkgs.qitechPackages.electron ];

    # Configure udev rules for EtherCAT device access
    services.udev.extraRules = ''
      # Allow access to network devices for ethercrab
      SUBSYSTEM=="net", ACTION=="add", ATTR{address}=="*", TAG+="uaccess", TAG+="udev-acl", GROUP="${cfg.group}"

      # USB device access if needed
      SUBSYSTEM=="usb", ATTRS{idVendor}=="*", ATTRS{idProduct}=="*", MODE="0660", GROUP="${cfg.group}"
    '';

    # Realtime slice: the only cgroup allowed on the isolated CPU 3 (system.slice and user.slice are
    # limited to 0-2 in configuration.nix). The server starts with the manager's default affinity
    # (0-2) and only its RT threads pin themselves to CPU 3.
    systemd.slices.rt = {
      description = "Realtime Slice";
      sliceConfig.AllowedCPUs = "0-3";
    };

    # Configure the systemd service
    systemd.services.qitech-control-server = {
      description = "QiTech Control Server";
      wantedBy = [ "multi-user.target" ];
      # Not ordered after ClickHouse: the server migrates the database in the background
      # and retries until ClickHouse answers, so a slow or failing ClickHouse can't hold
      # up the machines.
      after = [ "network.target" ];

      # Keep retrying failed bring-ups; the default 5/10s start limit trips with RestartSec = 2s.
      unitConfig.StartLimitIntervalSec = 0;

      serviceConfig = {
        Type = "simple";
        Slice = "rt.slice";
        User = cfg.user;
        Group = cfg.group;
        # read the whole system journal, which the server copies into ClickHouse
        SupplementaryGroups = [ "systemd-journal" ];
        ExecStart = "${cfg.package}/bin/qitech_control";
        ExecStopPost = "-${config.systemd.package}/bin/systemd-cat -t qitech-nic-stats ${nicStatsScript}";
        Restart = "always";
        RestartSec = "2s";
        # The machines run in this process: under memory pressure kill anything else first
        OOMScoreAdjust = -900;

        # Capabilities
        CapabilityBoundingSet = "CAP_NET_RAW CAP_IPC_LOCK CAP_NET_ADMIN CAP_SYS_NICE CAP_DAC_OVERRIDE";
        AmbientCapabilities = "CAP_NET_RAW CAP_IPC_LOCK CAP_NET_ADMIN CAP_SYS_NICE CAP_DAC_OVERRIDE";

        # Hardening options
        NoNewPrivileges = true;
        ProtectSystem = "strict";
        StateDirectory = "qitech";

        # Open only /proc/irq explicitly
        ReadWritePaths = [ "/proc/irq" ];
        ProtectHome = true;
        PrivateTmp = true;
        PrivateDevices = false;

        # Must disable this to allow /proc/irq writes
        ProtectKernelTunables = false;
        ProtectControlGroups = true;
        RestrictAddressFamilies = "AF_UNIX AF_INET AF_INET6 AF_NETLINK AF_PACKET";
        RestrictNamespaces = true;
        LockPersonality = true;
        MemoryDenyWriteExecute = false;

        # Logging
        StandardOutput = "journal";
        StandardError = "journal";
        SyslogIdentifier = "qitech-control-server";
      };

      environment = {
        RUST_BACKTRACE = "full";
        RUST_LOG = "info";
      };
    };

    # Periodic low-priority NIC counter snapshots on housekeeping CPUs (system.slice)
    # so hardware error/carrier counters remain in the persistent journal even after
    # an abrupt power-off.
    systemd.services.qitech-nic-stats = {
      description = "Log NIC statistics snapshot to journal";
      serviceConfig = {
        Type = "oneshot";
        Slice = "system.slice";
        Nice = 19;
        IOSchedulingClass = "idle";
        DynamicUser = true;
        ExecStart = "${nicStatsScript}";
        StandardOutput = "journal";
        StandardError = "journal";
        SyslogIdentifier = "qitech-nic-stats";
      };
    };

    systemd.timers.qitech-nic-stats = {
      description = "Periodic NIC statistics snapshot to journal";
      wantedBy = [ "timers.target" ];
      timerConfig = {
        OnBootSec = "2min";
        OnUnitActiveSec = "5min";
        AccuracySec = "30s";
      };
    };

    # Add real-time privileges
    security.pam.loginLimits = [
      {
        domain = cfg.user;
        type = "-";
        item = "rtprio";
        value = "99";
      }
      {
        domain = cfg.user;
        type = "-";
        item = "memlock";
        value = "unlimited";
      }
      {
        domain = cfg.user;
        type = "-";
        item = "nice";
        value = "-20";
      }
    ];
    # needed so dnsmasq can get managed by server
    security.polkit.extraConfig = ''
      polkit.addRule(function(action, subject) {
        if (action.id == "org.freedesktop.systemd1.manage-units" &&
            action.lookup("unit") == "dnsmasq.service" &&
            subject.user == "${cfg.user}") {
          return polkit.Result.YES;
        }
      });
    '';
  };
}
