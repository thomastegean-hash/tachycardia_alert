#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

BUILD_TYPE="${1:-debug}"

echo "==> [1/4] Type-checking TypeScript..."
pnpm exec tsc --noEmit

echo "==> [2/4] Building Vite production bundle..."
pnpm build

echo "==> [3/4] Syncing Capacitor Android project..."
npx cap sync android

echo "==> [4/4] Building Android APK ($BUILD_TYPE)..."
if [ -z "${JAVA_HOME:-}" ]; then
  for candidate in /opt/android-studio/jbr /usr/lib/jvm/default /usr/lib/jvm/java-21-openjdk /usr/lib/jvm/java-17-openjdk; do
    if [ -x "$candidate/bin/java" ]; then
      export JAVA_HOME="$candidate"
      export PATH="$JAVA_HOME/bin:$PATH"
      echo "    Using JAVA_HOME=$JAVA_HOME"
      break
    fi
  done
fi

if [ -z "${ANDROID_HOME:-}" ] && [ -d "$HOME/Android/Sdk" ]; then
  export ANDROID_HOME="$HOME/Android/Sdk"
  echo "    Using ANDROID_HOME=$ANDROID_HOME"
fi

cd "$ROOT_DIR/android"
chmod +x ./gradlew

if [ "$BUILD_TYPE" = "--release" ] || [ "$BUILD_TYPE" = "release" ]; then
  ./gradlew assembleRelease
  APK_PATH="$ROOT_DIR/android/app/build/outputs/apk/release/app-release-unsigned.apk"
else
  ./gradlew assembleDebug
  APK_PATH="$ROOT_DIR/android/app/build/outputs/apk/debug/app-debug.apk"
fi

echo ""
echo "Build complete!"
if [ -f "$APK_PATH" ]; then
  ls -lh "$APK_PATH"
fi
