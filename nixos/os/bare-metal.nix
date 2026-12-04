{ ... }:
{
  # Bootloader
  boot.loader.systemd-boot = {
    enable = true;
    consoleMode = "max"; # Use the highest available resolution
  };
  boot.loader.efi.canTouchEfiVariables = true;
  boot.tmp.cleanOnBoot = true;

  # Keep journald logs persistent across reboots with bounded disk usage and
  # 30s flush cadence so sudden power loss loses at most ~30s of WARN/INFO logs
  # without putting meaningful I/O load on low-power HMI hardware.
  services.journald = {
    storage = "persistent";
    extraConfig = ''
      SystemMaxUse=500M
      SyncIntervalSec=30s
    '';
  };

  imports = [
    ./configuration.nix
    (
      if builtins.pathExists "/etc/nixos/hardware-configuration.nix" then
        /etc/nixos/hardware-configuration.nix
      else
        ./ci-hardware-configuration.nix
    )
  ];
}
