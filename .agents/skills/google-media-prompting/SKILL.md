---
name: google-media-prompting
description: >-
  Google Cloud 공식 Nano Banana 이미지 프롬프트 가이드와 Veo 3.1 영상 프롬프트 가이드를
  기반으로 프로젝트의 히어로 비주얼, 배너, 프로모션 이미지/영상 프롬프트를 설계하는 스킬.
  이미지·영상 에셋 프롬프트 작성 또는 시각 콘셉트 시안 제작 시 사용한다.
---

# Google 공식 이미지(Nano Banana) & 영상(Veo 3.1) 프롬프트 스킬

공식 출처:
- Nano Banana 이미지 프롬프트 가이드: `https://cloud.google.com/blog/products/ai-machine-learning/ultimate-prompting-guide-for-nano-banana`
- Veo 3.1 영상 프롬프트 가이드: `https://cloud.google.com/blog/products/ai-machine-learning/ultimate-prompting-guide-for-veo-3-1`

## 1. Nano Banana (이미지 생성·편집) 프롬프트 공식
구조: `[Subject] + [Action/Pose] + [Setting/Environment] + [Composition & Camera] + [Lighting & Atmosphere] + [Style/Material] + [Color Palette from DESIGN.md] + [Constraints]`
- 구체적 재질(예: 브러시드 알루미늄, 새틴 메이플 넥, 반투명 글래스), 광원 방향, 피사계 심도(shallow DOF)를 명확히 기술한다.
- 제품/도면 원칙 준수: 실제 특정 기타 모델의 공식 제품 사진이나 공식 도면을 AI 생성 이미지로 위조·대체하지 않는다. AI 이미지는 브랜드 히어로 배너, 무드 일러스트, 빈 상태 배경 그래픽 등 비-카탈로그 장식 용도로만 사용한다.

## 2. Veo 3.1 (영상 생성) 프롬프트 공식
구조: `[Cinematography / Camera Motion] + [Subject] + [Action] + [Context / Setting] + [Style & Lighting] + [Audio / Ambience]`
- 카메라 움직임(slow dolly-in, subtle rack focus, smooth pan)과 프레임 일관성, 사운드 디자인(클린 일렉기타 아르페지오, 스튜디오 룸 앰비언스 등)을 함께 명시한다.
- 웹 삽입 시 자동 재생 무음 루프(`muted playsinline loop`) 및 `prefers-reduced-motion` 정적 포스터 폴백을 반드시 설계한다.
