{
  config,
  inputs,
  lib,
  pkgs,
  ...
}:
let
  gitInfo = import ../gitInfo.nix { inherit pkgs; };
in
{
  boot.kernelPackages = pkgs.linuxPackages_6_18;
  # Disable filesystems with Out-of-tree kernel modules
  boot.supportedFilesystems.zfs = lib.mkForce false;
  boot.supportedFilesystems.bcachefs = lib.mkForce false;
  boot.kernelParams = [
    "preempt=full"
    # Graphical
    "logo.nologo" # Remove kernel logo during boot

    # Memory Management
    "transparent_hugepage=always" # Use larger memory pages for memory intense applications
    "nmi_watchdog=0" # Disable NMI watchdog for reduced CPU overhead and realtime execution

    # High-throughput ethernet parameters
    "pcie_aspm=off" # Disable PCIe power management for NICs
    "intel_iommu=off" # Disable IOMMU (performance gain)

    # Reliability
    "panic=10" # Auto-reboot 10 seconds after kernel panic
    "oops=panic" # Treat kernel oops as panic for auto-recovery
    "usbcore.autosuspend=-1" # Possibly fixes dre disconnect issue?

    # Realtime core isolation (CPU 3 = EtherCAT loop + IO thread + NIC IRQ, CPUs 0-2 = housekeeping)
    # Userspace is kept off CPU 3 via cgroup cpusets (see systemd.slices below) instead of isolcpus,
    # so the isolation can be lifted at runtime (e.g. during updates, see nixos-install.sh).
    "nohz_full=3" # Stop the periodic scheduler tick on CPU 3 while only one task runs there; also keeps unbound kthreads, workqueues and timers on CPUs 0-2.
    "rcu_nocbs=3" # Move RCU (Read-Copy Update) callback processing away from CPU 3.
    "irqaffinity=0-2" # Default affinity for device IRQs; the server moves the EtherCAT NIC IRQ to CPU 3 itself.
    "isolcpus=managed_irq,3" # Only steers kernel-managed (per-queue) IRQs off CPU 3; does NOT remove CPU 3 from the scheduler.
  ];

  # Housekeeping cpusets: all userspace except the realtime server (rt.slice, see modules/qitech.nix)
  # may only run on CPUs 0-2. These are hard limits, unlike affinity a process cannot escape them.
  # During updates nixos-install.sh temporarily widens system.slice and user.slice to all CPUs.
  systemd.slices.system.sliceConfig.AllowedCPUs = "0-2";
  systemd.slices.user.sliceConfig.AllowedCPUs = "0-2";
  # PID 1 (init.scope) has no unit file, so set the manager's affinity. It is also inherited as the
  # default affinity of every spawned process (the realtime server widens it for its RT threads).
  systemd.settings.Manager.CPUAffinity = "0-2";

  boot.kernel.sysctl = {
    "kernel.panic_on_oops" = 1; # Reboot on kernel oops
    "kernel.panic" = 10; # Reboot after 10 seconds on panic
    "vm.swappiness" = 10; # Reduce swap usage
    "kernel.sysrq" = 1; # Enable SysRq for emergency control
  };

  nix = {
    package = pkgs.nixVersions.stable;
    settings = {
      substituters = [ "https://qitech.cachix.org" ];
      trusted-public-keys = [
        "qitech.cachix.org-1:l7UTb2FOVAEpRTGTUQTBBPis0JhXZGiANPDKBRbO8Vo="
      ];
      experimental-features = [
        "nix-command"
        "flakes"
      ];
      cores = 0; # Use all CPUs available to the build; the system.slice cpuset decides how many that is
      http-connections = 10;
      download-attempts = 15;
    };
  };

  # Create a realtime group
  users.groups.realtime = { };

  # Configure real-time privileges
  security.pam.loginLimits = [
    {
      domain = "@realtime";
      type = "-";
      item = "rtprio";
      value = "99";
    }
    {
      domain = "@realtime";
      type = "-";
      item = "memlock";
      value = "unlimited";
    }
    {
      domain = "@realtime";
      type = "-";
      item = "nice";
      value = "-20";
    }
  ];

  networking.hostName = "nixos";

  # Enable networking
  networking.networkmanager.enable = true;
  # ... but do not interfere with ethercat
  networking.networkmanager.unmanaged = [ "type:ethernet" ];

  # USB Wi-Fi dongles (for displays that ship without a network card)
  # Firmware for Realtek/Intel/MediaTek Wi-Fi and Bluetooth (e.g. rtw89 RTL8851BU)
  hardware.enableRedistributableFirmware = true;
  # Switch dongles that enumerate as a "driver CD" into Wi-Fi mode
  hardware.usb-modeswitch.enable = true;

  # Enable the X11 windowing system.
  services.displayManager.gdm = {
    enable = true;
    autoSuspend = false;
  };
  services.desktopManager.gnome.enable = true;

  services.caddy = {
    enable = true;
    # This puts the import at the TOP of the Caddyfile (Global Scope)
    extraConfig = ''
      import /var/lib/caddy/auth_snippet.conf
    '';

    virtualHosts.":443" = {
      extraConfig = ''
        import machine_basic_auth

        reverse_proxy localhost:3001

        tls internal {
          on_demand
        }

      '';
    };
  };

  systemd.services.caddy.serviceConfig.ReadOnlyPaths = [ "/var/lib/caddy/auth_snippet.conf" ];
  #services.caddy = {
  #  enable = true;
  #  virtualHosts."localhost".extraConfig = ''
  #    respond "Hello, world!"
  #  '';
  #};

  # Disable sleep/suspend
  systemd.targets.sleep.enable = false;
  systemd.targets.suspend.enable = false;
  systemd.targets.hibernate.enable = false;
  systemd.targets.hybrid-sleep.enable = false;

  # Additional power management settings
  powerManagement = {
    enable = true;
    cpuFreqGovernor = "performance";
    # Disable power throttling for peripheral devices
    powertop.enable = false;
  };

  services.logind = {
    # Structured settings for logind.conf
    settings = {
      Login = {
        HandlePowerKey = "ignore";
        HandleSuspendKey = "ignore";
        HandleHibernateKey = "ignore";
        HandleLidSwitch = "ignore";
        IdleAction = "ignore";
      };
    };
  };

  # Enable sound with pipewire.
  security.rtkit.enable = true;
  services.pipewire = {
    enable = true;
    alsa.enable = true;
    pulse.enable = true;
  };

  # Enable graphics acceleration
  hardware.graphics.enable = true;

  services.libinput.enable = true;
  services.libinput.touchpad.tapping = true;
  services.touchegg.enable = false;

  # Enable the QiTech Control server
  services.qitech = {
    enable = true;
    user = "qitech-service";
    group = "qitech-service";
    package = pkgs.qitechPackages.server;
  };

  users.users.qitech = {
    isNormalUser = true;
    description = "QiTech HMI";
    extraGroups = [
      "networkmanager"
      "wheel"
      "realtime"
      "wireshark"
    ];
  };

  home-manager.useGlobalPkgs = true;
  home-manager.useUserPackages = true;
  home-manager.users.qitech = import ./home.nix;
  home-manager.extraSpecialArgs = {
    inherit inputs;
  };

  security.sudo.wheelNeedsPassword = false;
  # The equivalent for pkexec (graphical sudo)
  security.polkit.extraConfig = ''
    polkit.addRule(function(action, subject) {
      if (subject.isInGroup("wheel")) {
        return polkit.Result.YES;
      }
    });
  '';

  # Enable automatic login for the user.
  services.displayManager.autoLogin.enable = true;
  services.displayManager.autoLogin.user = "qitech";

  # Workaround for GNOME autologin: https://github.com/NixOS/nixpkgs/issues/103746#issuecomment-945091229
  systemd.services."getty@tty1".enable = false;
  systemd.services."autovt@tty1".enable = false;

  # Install firefox.
  programs.firefox.enable = true;

  # Enable Wireshark with proper permissions
  programs.wireshark.enable = true;

  documentation.doc.enable = false;
  services.gnome.core-apps.enable = false;
  services.gnome.localsearch.enable = false;
  services.gnome.tinysparql.enable = false;
  environment.gnome.excludePackages = [
    pkgs.gnome-tour
    pkgs.orca
  ];
  environment.systemPackages = with pkgs; [
    # Bare minimum gnome desktop
    gnome-console
    gnome-tweaks
    loupe
    mpv
    nautilus
    gnomeExtensions.no-overview
    # Utilities
    git
    btop
    htop
    wireshark
    pciutils
    fastfetch
    caddy
    # QiTech Frontend
    pkgs.qitechPackages.electron
  ];

  # Set system wide env variables
  environment.variables = {
    QITECH_OS = "true";
    QITECH_OS_GIT_TIMESTAMP = gitInfo.gitTimestamp;
    QITECH_OS_GIT_COMMIT = gitInfo.gitCommit;
    QITECH_OS_GIT_ABBREVIATION = gitInfo.gitAbbreviation;
    QITECH_OS_GIT_URL = gitInfo.gitUrl;
  };

  # Set revision label
  system.nixos.label = "${gitInfo.gitAbbreviationEscaped}_${gitInfo.gitCommit}";

  networking.firewall.allowedUDPPorts = [
    53
    67
    69
  ];
  networking.firewall.allowedTCPPorts = [ 443 ];

  i18n.supportedLocales = [ "all" ];

  # Dont edit
  system.stateVersion = "24.11";

  # Leave the time zone to GNOME / timedatectl. The ClickHouse module would set UTC, because
  # ClickHouse reads its zone at startup; it gets its own below instead.
  time.timeZone = lib.mkOverride 900 null;
  systemd.services.clickhouse.environment.TZ = "UTC";

  # The machines matter more than their history: ClickHouse is killed first when memory runs
  # out, and comes back on its own.
  systemd.services.clickhouse.serviceConfig = {
    Restart = "on-failure";
    RestartSec = "10s";
    OOMScoreAdjust = 500;
  };

  # Machines that ran ClickHouse before the log settings below still have its old log tables:
  # the ones now disabled, and the ones ClickHouse renamed to `<name>_<n>` because their
  # definition changed. Neither expires, so drop them.
  systemd.services.clickhouse-drop-old-logs = {
    description = "Drop outdated ClickHouse log tables";
    wantedBy = [ "multi-user.target" ];
    requires = [ "clickhouse.service" ];
    after = [ "clickhouse.service" ];
    path = [ config.services.clickhouse.package ];
    serviceConfig = {
      Type = "oneshot";
      DynamicUser = true;
    };
    environment.HOME = "/tmp";
    script = ''
      client() { clickhouse-client --host 127.0.0.1 "$@"; }
      # ClickHouse renames on the first write, so force that now
      client --query "SYSTEM FLUSH LOGS"
      client --query "
        SELECT 'DROP TABLE system.' || name || ' SETTINGS max_table_size_to_drop = 0;'
        FROM system.tables
        WHERE database = 'system' AND engine LIKE '%MergeTree'
          AND match(name, '^(metric_log|asynchronous_metric_log|trace_log|part_log|query_metric_log|processors_profile_log)$|_log_[0-9]+$')
        FORMAT TSVRaw
      " | client --multiquery
    '';
  };

  # define clickhouse db service
  services.clickhouse = {
    enable = true;

    serverConfig = {
      listen_host = "127.0.0.1";
      http_port = 8123;
      tcp_port = 9000;

      max_connections = 128;
      max_concurrent_queries = 128;

      # Default is 0.9, which leaves too little for the server and the UI
      max_server_memory_usage_to_ram_ratio = 0.5;

      # ClickHouse's own log tables have no expiry by default and would fill the disk
      system_tables.ttl = "event_date + INTERVAL 7 DAY DELETE";
      total_memory_profiler_step = 0;
    };

    # Log tables that grow all the time and that nothing here reads
    extraServerConfig = ''
      <clickhouse>
        <metric_log remove="1"/>
        <asynchronous_metric_log remove="1"/>
        <trace_log remove="1"/>
        <part_log remove="1"/>
        <query_metric_log remove="1"/>
        <processors_profile_log remove="1"/>
      </clickhouse>
    '';

    usersConfig = {
      users = {
        default = {
          networks = {
            ip = [
              "127.0.0.1"
              "::1"
            ];
          };
        };
      };

      profiles = {
        default = {
          max_memory_usage = 4294967296;
          max_execution_time = 300;
        };
      };
    };
  };
}
