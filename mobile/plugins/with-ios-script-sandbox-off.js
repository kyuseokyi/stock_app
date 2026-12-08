// iOS 빌드 스크립트 샌드박스 끄기 — ENABLE_USER_SCRIPT_SANDBOXING = NO (모든 빌드 설정)
// 이유: Debug·실기기 빌드에서 react-native-xcode.sh 가 Metro 주소를 앱 안 ip.txt 에 쓰는데,
//   샌드박스가 켜져 있으면 선언되지 않은 출력이라 "Operation not permitted" 로 실패한다(2026-12-08 확인).
//   ios/ 는 git 제외·prebuild --clean 때마다 다시 만들어지므로 Xcode 에서 직접 끄면 사라진다 → prebuild 때 이 플러그인이 넣는다.
// Release(스토어·preview) 빌드는 ip.txt 를 쓰지 않아 원래 영향이 없다.
const { withXcodeProject } = require('expo/config-plugins');

module.exports = function withIosScriptSandboxOff(config) {
  return withXcodeProject(config, (c) => {
    const configs = c.modResults.pbxXCBuildConfigurationSection();
    for (const key of Object.keys(configs)) {
      const bs = configs[key] && configs[key].buildSettings;
      if (bs) bs.ENABLE_USER_SCRIPT_SANDBOXING = 'NO';
    }
    return c;
  });
};
