cask "betterspice" do
  version "1.1.0"
  sha256 "bd734fa35d9c5d15461d955aa1d40c62ee9140aba78e9f119711d5e16cebe949"

  url "https://github.com/arwidcool/BetterSPICE/releases/download/betterspice-v#{version}/BetterSPICE-#{version}-macOS-arm64.dmg",
      verified: "github.com/arwidcool/BetterSPICE/"
  name "BetterSPICE"
  desc "SPICE circuit simulator that runs while you draw"
  homepage "https://bspicesim.com/"

  livecheck do
    url :url
    regex(/^betterspice[._-]v?(\d+(?:\.\d+)+)$/i)
    strategy :github_latest
  end

  depends_on arch: :arm64
  depends_on macos: ">= :big_sur"

  app "BetterSPICE.app"
  binary "#{appdir}/BetterSPICE.app/Contents/MacOS/bspice"

  # The build is not notarized (see docs/INSTALL.md, "macOS Gatekeeper"): without this the first start is blocked.
  postflight do
    system_command "/usr/bin/xattr",
                   args: ["-dr", "com.apple.quarantine", "#{appdir}/BetterSPICE.app"],
                   sudo: false
  end

  # Only the model-library download is large; it is a separate Full installer and not part of this cask.
  zap trash: [
    "~/Library/Application Support/app.betterspice.desktop",
    "~/Library/Caches/app.betterspice.desktop",
    "~/Library/Logs/app.betterspice.desktop",
    "~/Library/Saved Application State/app.betterspice.desktop.savedState",
    "~/Library/WebKit/app.betterspice.desktop",
  ]
end
