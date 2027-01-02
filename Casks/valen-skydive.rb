cask "valen-skydive" do
  version "0.7.2"
  sha256 "5eefde11174b82d60d0b60290605db7e7e2b7b02f8af5db55caa3238c16e8a27"

  url "https://github.com/Valen-Team/Valen-Skydive/releases/download/v#{version}/Open-Skydive-#{version}-mac-arm64.dmg"
  name "Valen Skydive"
  desc "Steer a desktop with speech, text and live annotations"
  homepage "https://github.com/Valen-Team/Valen-Skydive"

  depends_on arch: :arm64
  depends_on macos: ">= :sonoma"

  app "Open Skydive.app"

  zap trash: [
    "~/Library/Application Support/open-skydive",
    "~/Library/Preferences/org.valenteam.open-skydive.plist",
    "~/.cache/open-skydive",
  ]
end
