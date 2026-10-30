{
  # BetterSPICE for Nix / NixOS, built from source on the system's own WebKitGTK, Mesa and GPU drivers.
  # The package expressions are in nix/ (nix/README.md: install, NixOS, home-manager, troubleshooting).
  # This file sits at the repository root so a plain copy of the source (no .git) builds too.
  #
  #   nix run .#betterspice-full        app + bspice + model library
  #   nix build .#betterspice           app + bspice (models: ~/.local/share/BetterSPICE/models or BSPICE_MODELS)
  #   nix build .#betterspice-models    the vendor model library alone (needs the Model library zip, see nix/models.nix)
  description = "BetterSPICE: live circuit simulator (Tauri 2 desktop app, bspice CLI, vendor model library)";

  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";

  outputs =
    { self, nixpkgs }:
    let
      systems = [
        "x86_64-linux"
        "aarch64-linux"
      ];
      forAllSystems = f: nixpkgs.lib.genAttrs systems (system: f nixpkgs.legacyPackages.${system});
    in
    {
      packages = forAllSystems (
        pkgs:
        let
          bs = import ./nix { inherit pkgs; };
        in
        bs // { default = bs.betterspice-full; }
      );

      # pkgs.betterspice, pkgs.betterspice-full, pkgs.betterspice-models in a NixOS / home-manager configuration
      overlays.default = final: _prev: import ./nix { pkgs = final; };

      formatter = forAllSystems (pkgs: pkgs.nixfmt);
    };
}
