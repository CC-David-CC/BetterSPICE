# BetterSPICE for non-flake Nix: nixpkgs pinned to the revision in flake.lock.
#   nix-build -A betterspice-full        (or -A betterspice, -A betterspice-models)
#   nix-env -f . -iA betterspice-full
# Another nixpkgs: nix-build --arg pkgs 'import <nixpkgs> { }' -A betterspice-full
let
  lock = builtins.fromJSON (builtins.readFile ./flake.lock);
  n = lock.nodes.nixpkgs.locked;
  pinned = fetchTarball {
    url = "https://github.com/${n.owner}/${n.repo}/archive/${n.rev}.tar.gz";
    sha256 = n.narHash;
  };
in
{
  pkgs ? import pinned { },
}:
import ./nix { inherit pkgs; }
