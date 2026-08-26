# Project Rules: Satellite Tracking Module

## Rules & Guidelines

1. **위성 궤도 계산 라이브러리 및 데이터 소스**
   - 위성 궤도 계산 라이브러리는 `satellite.js`를 사용하고, 데이터 소스는 CelesTrak GP API를 사용한다.

2. **좌표계 변환 표준**
   - 모든 궤도 계산은 ECI -> Geodetic(위도, 경도, 고도) 변환 표준을 준수한다.

3. **데이터 캐싱**
   - TLE 데이터는 브라우저 `localStorage` 또는 `IndexedDB`에 4시간 TTL로 캐싱한다.

4. **코드 품질 및 테스트 표준**
   - 신규 추가되는 모듈은 반드시 TypeScript 엄격 모드(`strict`)와 단위 테스트(Jest/Vitest)를 100% 통과해야 한다.
