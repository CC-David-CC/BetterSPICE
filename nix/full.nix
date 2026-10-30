# betterspice with the model library: the same app, desktop entry and icons, with betterspice and bspice wrapped so
# BSPICE_MODELS ends with the library (a BSPICE_MODELS the user sets comes first and wins).
{
  lib,
  symlinkJoin,
  makeWrapper,
  betterspice,
  betterspice-models,
}:

symlinkJoin {
  pname = "betterspice-full";
  inherit (betterspice) version;
  # the models are not linked in (200,000 symlinks); the wrappers name the store path, which keeps it in the closure
  paths = [ betterspice ];
  nativeBuildInputs = [ makeWrapper ];
  postBuild = ''
    for b in betterspice bspice; do
      rm "$out/bin/$b"
      makeWrapper "${betterspice}/bin/$b" "$out/bin/$b" \
        --suffix BSPICE_MODELS : "${betterspice-models}/share/betterspice/models"
    done
  '';
  passthru = {
    inherit betterspice betterspice-models;
  };
  meta = betterspice.meta // {
    description = "BetterSPICE with the vendor model library";
  };
}
