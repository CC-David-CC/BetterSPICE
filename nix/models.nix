# The BetterSPICE Model library: the vendor SPICE model files behind the catalog (catalog/, library/raw,
# library/raw-fix, library/encrypted, sources/models/...), unpacked from the Model library zip the installers ship
# (scripts/installer/pack-model-library.py). The vendor files are not in the repository and have no download URL, so
# the zip is added to the Nix store once by hand:
#
#   nix-store --add-fixed sha256 BetterSPICE-0.2.0-beta-Model-Library.zip
#   (or: nix store add --mode flat BetterSPICE-0.2.0-beta-Model-Library.zip)
#
# Installs to $out/share/betterspice/models; betterspice-full points BSPICE_MODELS there.
{
  stdenvNoCC,
  requireFile,
  unzip,
}:

stdenvNoCC.mkDerivation {
  pname = "betterspice-models";
  version = "0.2.0";

  src = requireFile {
    name = "BetterSPICE-0.2.0-beta-Model-Library.zip";
    sha256 = "389b27e5a7b93d82f76a1f8985fc4e426977987c45c8b557ba5fa2af0f2ec014";
    message = ''
      The BetterSPICE Model library zip is not in the Nix store. It is in the installer folder
      (Model-Library/BetterSPICE-0.2.0-beta-Model-Library.zip, 897 MB). Add it once with

        nix-store --add-fixed sha256 /path/to/BetterSPICE-0.2.0-beta-Model-Library.zip

      and build again. (sha256 389b27e5a7b93d82f76a1f8985fc4e426977987c45c8b557ba5fa2af0f2ec014)
    '';
    # requireFile marks its file unfree, which would make every build need allowUnfree. The zip holds the vendors'
    # published model files under their own terms (models/README.txt); marked free here only so it builds as is.
    meta.license = {
      shortName = "betterspice-vendor-models";
      fullName = "Vendor SPICE models, each under its maker's terms";
      free = true;
      redistributable = true;
    };
  };

  nativeBuildInputs = [ unzip ];

  unpackPhase = ''
    runHook preUnpack
    unzip -q "$src"
    runHook postUnpack
  '';

  installPhase = ''
    runHook preInstall
    test -f models/catalog/categories.json
    mkdir -p $out/share/betterspice
    mv models $out/share/betterspice/models
    runHook postInstall
  '';

  # 200,000 data files: nothing to strip, patch or wrap
  dontFixup = true;
  # a local unpack is faster than a binary-cache round trip of 2 GB
  preferLocalBuild = true;

  meta = {
    description = "BetterSPICE Model library: vendor SPICE models for the BetterSPICE catalog";
    # the vendors' own model files under their makers' terms; no meta.license so it builds without allowUnfree
  };
}
