// 문법 문제 생성 기능의 초기 데이터 시드 스크립트.
// 구조 데이터(카테고리/태그/유형/프로필/호환성)는 code 기준 upsert — 재실행해도 안전.
// 콘텐츠 데이터(grammar_concept_rules)는 "없으면 insert, 있으면 보존" — 운영 중 손으로
// 다듬은 규칙이 재시드로 덮어써지지 않게 한다. 이 스크립트는 (다른 throwaway 스크립트와
// 달리) 버전관리에 보존한다 — 신규 개념 추가 시 다시 실행해야 하기 때문.
//
// 실행: node scripts/seed-grammar-categories.mjs

import { readFileSync } from 'fs';
import { createClient } from '@supabase/supabase-js';

function loadEnv() {
  const txt = readFileSync(new URL('../.env.local', import.meta.url), 'utf-8');
  const env = {};
  // .env.local이 CRLF(Windows 줄바꿈)일 수 있다 — JS 정규식의 "."은 \r을 매칭하지 않아
  // "(.*)$ "가 통째로 실패하므로, 줄 끝 \r을 먼저 제거한 뒤 매칭한다.
  for (const rawLine of txt.split('\n')) {
    const line = rawLine.replace(/\r$/, '');
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m) env[m[1]] = m[2].trim();
  }
  return env;
}

const env = loadEnv();
const db = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY);

// ─────────────────────────────────────────────────────────────────────────
// 1) 22개 대분류 전체 — 사용자가 제공한 taxonomy 원문을 그대로 반영.
// ─────────────────────────────────────────────────────────────────────────
const TAXONOMY = [
  { name: '문장의 형식', children: [
    { name: '기본 문장 형식', leaves: ['1형식', '2형식', '3형식', '4형식', '5형식'] },
    { name: '자동사와 타동사', leaves: ['완전자동사', '불완전자동사', '완전타동사', '불완전타동사', '혼동하기 쉬운 자동사·타동사'] },
    { name: '감각동사', leaves: ['look', 'sound', 'smell', 'taste', 'feel'] },
    { name: '수여동사', leaves: ['to를 사용하는 수여동사', 'for를 사용하는 수여동사', 'of를 사용하는 동사', '4형식에서 3형식으로 전환'] },
    { name: '사역동사', leaves: ['make', 'have', 'let'] },
    { name: '지각동사', leaves: ['지각동사 + 원형부정사', '지각동사 + 현재분사', '지각동사 + 과거분사'] },
    { name: '준사역동사', leaves: ['help', 'get'] },
    { name: '목적격보어', leaves: ['명사', '형용사', 'to부정사', '원형부정사', '현재분사', '과거분사'] },
  ]},
  { name: '시제', children: [
    { name: '기본시제', leaves: ['현재시제', '과거시제', '미래시제'] },
    { name: '진행형', leaves: ['현재진행', '과거진행', '미래진행'] },
    { name: '현재완료', leaves: ['경험', '계속', '완료', '결과'] },
    { name: '과거완료', leaves: ['대과거', '경험', '계속', '완료', '결과'] },
    { name: '미래완료', leaves: ['미래완료의 용법'] },
    { name: '완료진행형', leaves: ['현재완료진행', '과거완료진행', '미래완료진행'] },
    { name: '시제의 특수 용법', leaves: ['시간·조건 부사절의 시제', '진행형으로 쓰기 어려운 동사'] },
    { name: '시제의 구별', leaves: ['현재와 현재진행', '과거와 현재완료', '과거와 과거완료', '현재완료와 현재완료진행'] },
  ]},
  { name: '조동사', children: [
    { name: '능력과 가능', leaves: ['can', 'could', 'be able to'] },
    { name: '허가와 추측', leaves: ['may', 'might'] },
    { name: '의무와 필요', leaves: ['must', 'have to', 'should', 'ought to', 'need'] },
    { name: '의지와 요청', leaves: ['will', 'would', 'shall'] },
    { name: '조동사 관용표현', leaves: ['had better', 'would rather', 'may well', 'may as well', 'cannot help but'] },
    { name: '과거의 습관', leaves: ['used to', 'would'] },
    { name: '조동사 완료형', leaves: ['must have p.p.', 'may/might have p.p.', 'cannot have p.p.', 'should have p.p.', 'could have p.p.', 'need not have p.p.'] },
    { name: '조동사의 구별', leaves: ["must와 have to", "must not과 don't have to", 'used to와 be used to'] },
  ]},
  { name: '수동태', children: [
    { name: '기본 수동태', leaves: ['현재시제 수동태', '과거시제 수동태', '미래시제 수동태'] },
    { name: '진행형 수동태', leaves: ['현재진행 수동태', '과거진행 수동태'] },
    { name: '완료형 수동태', leaves: ['현재완료 수동태', '과거완료 수동태', '미래완료 수동태'] },
    { name: '조동사 수동태', leaves: ['조동사 + be + p.p.', '조동사 + have been + p.p.'] },
    { name: '4형식 수동태', leaves: ['간접목적어를 주어로 하는 수동태', '직접목적어를 주어로 하는 수동태'] },
    { name: '5형식 수동태', leaves: ['명사·형용사 목적격보어', '사역동사의 수동태', '지각동사의 수동태'] },
    { name: '특수 수동태', leaves: ['구동사의 수동태', '명사절의 수동태', 'by 이외의 전치사를 사용하는 수동 표현'] },
    { name: '수동태의 구별', leaves: ['능동태와 수동태', '동작 수동태와 상태 표현', '수동태가 불가능한 동사'] },
  ]},
  { name: '부정사', children: [
    { name: '명사적 용법', leaves: ['주어', '목적어', '보어'] },
    { name: '형용사적 용법', leaves: ['명사 수식', 'be to 용법'] },
    { name: '부사적 용법', leaves: ['목적', '감정의 원인', '결과', '판단의 근거', '형용사 수식', '조건'] },
    { name: '의미상 주어', leaves: ['for + 목적격', 'of + 목적격'] },
    { name: '부정사의 형태', leaves: ['단순부정사', '완료부정사', '진행부정사', '수동부정사', '완료수동부정사', '부정형'] },
    { name: '원형부정사', leaves: ['사역동사', '지각동사', '준사역동사 관련 용법'] },
    { name: '부정사 특수구문', leaves: ['의문사 + to부정사', 'too ~ to', 'enough to', 'so as to', 'in order to'] },
    { name: '독립부정사', leaves: ['to tell the truth', 'to be honest', 'needless to say 등'] },
    { name: '대부정사', leaves: ['반복되는 동사구를 대신하는 to'] },
  ]},
  { name: '동명사', children: [
    { name: '동명사의 기본 용법', leaves: ['주어', '목적어', '보어', '전치사의 목적어'] },
    { name: '동명사의 의미상 주어', leaves: ['소유격', '목적격'] },
    { name: '동명사의 형태', leaves: ['단순동명사', '완료동명사', '수동동명사', '완료수동동명사', '부정형'] },
    { name: '동명사를 목적어로 취하는 동사', leaves: ['enjoy', 'avoid', 'finish', 'mind', 'suggest', 'consider 등'] },
    { name: 'to부정사와 동명사', leaves: ['to부정사만 목적어로 취하는 동사', '동명사만 목적어로 취하는 동사', '둘 다 가능한 동사'] },
    { name: '목적어에 따른 의미 변화', leaves: ['remember', 'forget', 'regret', 'stop', 'try', 'mean', 'go on'] },
    { name: '동명사 관용표현', leaves: ['cannot help -ing', 'be worth -ing', 'look forward to -ing', 'be used to -ing', 'have difficulty -ing 등'] },
    { name: '동명사와 현재분사', leaves: ['명사적 용법과 형용사적 용법 구별'] },
  ]},
  { name: '분사', children: [
    { name: '분사의 기본 형태', leaves: ['현재분사', '과거분사'] },
    { name: '분사의 명사 수식', leaves: ['전치수식', '후치수식'] },
    { name: '분사의 보어 용법', leaves: ['주격보어', '목적격보어'] },
    { name: '감정분사', leaves: ['감정을 유발하는 현재분사', '감정 상태를 나타내는 과거분사'] },
    { name: '현재분사와 과거분사', leaves: ['능동과 수동의 구별', '진행과 완료의 구별'] },
    { name: '분사의 특수 용법', leaves: ['자동사의 과거분사', '복합형용사 형태의 분사'] },
  ]},
  { name: '분사구문', children: [
    { name: '기본 분사구문', leaves: ['시간', '이유', '조건', '양보', '부대상황'] },
    { name: '능동·수동 분사구문', leaves: ['V-ing', 'being + p.p.', 'p.p.'] },
    { name: '완료분사구문', leaves: ['having + p.p.', 'having been + p.p.'] },
    { name: '부정 분사구문', leaves: ['not + V-ing', 'not having + p.p.', 'not having been + p.p.'] },
    { name: '독립분사구문', leaves: ['의미상 주어가 있는 분사구문'] },
    { name: '접속사 포함 분사구문', leaves: ['when, while, if, though 등의 접속사 유지'] },
    { name: 'with 분사구문', leaves: ['with + 명사 + 현재분사', 'with + 명사 + 과거분사'] },
    { name: '관용적 분사구문', leaves: ['generally speaking', 'judging from', 'considering', 'speaking of 등'] },
    { name: '분사구문 전환', leaves: ['부사절에서 분사구문으로 전환', '분사구문에서 부사절로 전환'] },
  ]},
  { name: '관계사', children: [
    { name: '관계대명사', leaves: ['주격 관계대명사', '목적격 관계대명사', '소유격 관계대명사'] },
    { name: '관계대명사 that', leaves: ['that의 기본 용법', 'that을 선호하는 경우', 'that을 사용할 수 없는 경우'] },
    { name: '관계대명사 what', leaves: ['what의 기본 용법', 'what과 that의 구별'] },
    { name: '관계부사', leaves: ['when', 'where', 'why', 'how'] },
    { name: '관계사의 계속적 용법', leaves: ['관계대명사의 계속적 용법', '관계부사의 계속적 용법'] },
    { name: '관계사의 생략', leaves: ['목적격 관계대명사 생략', '관계대명사 + be동사 생략', '관계부사 생략'] },
    { name: '전치사와 관계대명사', leaves: ['전치사 + whom', '전치사 + which'] },
    { name: '복합관계대명사', leaves: ['whoever', 'whichever', 'whatever'] },
    { name: '복합관계부사', leaves: ['whenever', 'wherever', 'however'] },
    { name: '유사관계대명사', leaves: ['as', 'than', 'but'] },
    { name: '관계사의 구별', leaves: ['관계대명사와 관계부사', '관계대명사 that과 접속사 that', '관계대명사 what과 의문사 what'] },
  ]},
  { name: '접속사', children: [
    { name: '등위접속사', leaves: ['and', 'but', 'or', 'so', 'for', 'yet', 'nor'] },
    { name: '명사절 접속사', leaves: ['that', 'whether', 'if'] },
    { name: '시간 부사절', leaves: ['when', 'while', 'before', 'after', 'until', 'since', 'as soon as', 'once'] },
    { name: '이유 부사절', leaves: ['because', 'since', 'as', 'now that'] },
    { name: '조건 부사절', leaves: ['if', 'unless', 'provided that', 'as long as', 'in case'] },
    { name: '양보·대조 부사절', leaves: ['although', 'though', 'even though', 'even if', 'whereas', 'while'] },
    { name: '목적 부사절', leaves: ['so that', 'in order that'] },
    { name: '결과 부사절', leaves: ['so ~ that', 'such ~ that'] },
    { name: '상관접속사', leaves: ['both A and B', 'either A or B', 'neither A nor B', 'not A but B', 'not only A but also B'] },
    { name: '접속사 관용구문', leaves: ['as if', 'as though', 'no sooner ~ than', 'hardly ~ when'] },
    { name: '접속사의 구별', leaves: ['접속사와 전치사', '접속사와 접속부사', 'if와 whether'] },
  ]},
  { name: '가정법', children: [
    { name: '가정법 과거', leaves: ['if절의 과거형', '주절의 조동사 과거형'] },
    { name: '가정법 과거완료', leaves: ['if + had p.p.', 'would/could/might have p.p.'] },
    { name: '혼합가정법', leaves: ['과거 조건과 현재 결과', '현재 조건과 과거 결과'] },
    { name: '가정법 미래', leaves: ['if + should', 'if + were to'] },
    { name: 'I wish 가정법', leaves: ['I wish + 과거형', 'I wish + 과거완료형'] },
    { name: 'as if 가정법', leaves: ['as if + 과거형', 'as if + 과거완료형'] },
    { name: '가정법 도치', leaves: ['Were, Had, Should를 이용한 if 생략'] },
    { name: 'if 대용 표현', leaves: ['without', 'but for', 'otherwise', 'but that'] },
    { name: '요구·제안·명령의 가정법', leaves: ['suggest, insist, demand, recommend, essential, necessary 등 + (should) 동사원형'] },
    { name: '기타 가정법', leaves: ["It's time + 과거형", 'would rather + 주어 + 과거형'] },
  ]},
  { name: '비교구문', children: [
    { name: '원급 비교', leaves: ['as ~ as', 'not as/so ~ as', 'as much/many as'] },
    { name: '비교급', leaves: ['규칙 비교급', '불규칙 비교급', '비교급 + than'] },
    { name: '비교급 강조', leaves: ['much', 'far', 'even', 'still', 'a lot'] },
    { name: '최상급', leaves: ['규칙 최상급', '불규칙 최상급', 'one of the 최상급'] },
    { name: '배수 표현', leaves: ['배수사 + as ~ as', '배수사 + 비교급 + than'] },
    { name: '비교급 특수구문', leaves: ['비교급 and 비교급', 'the 비교급 ~ the 비교급'] },
    { name: '최상급 대용 표현', leaves: ['비교급 + than any other', '부정주어 + 비교급', '부정주어 + 원급'] },
    { name: '비교 관용표현', leaves: ['no more than', 'not more than', 'no less than', 'not less than', 'no better than'] },
    { name: '비교 대상의 일치', leaves: ['비교 대상의 논리적 일치', 'that/those를 이용한 비교'] },
  ]},
  { name: '일치', children: [
    { name: '기본 수 일치', leaves: ['단수 주어', '복수 주어', '긴 수식어가 포함된 주어'] },
    { name: '특수 주어의 수 일치', leaves: ['동명사 주어', 'to부정사 주어', '명사절 주어', '집합명사 주어'] },
    { name: '수량 표현의 수 일치', leaves: ['some of', 'most of', 'all of', '분수', '백분율'] },
    { name: '부정대명사의 수 일치', leaves: ['each', 'every', 'either', 'neither', 'none'] },
    { name: '접속사의 수 일치', leaves: ['and', 'or', 'either ~ or', 'neither ~ nor', 'not only ~ but also'] },
    { name: '관계절의 수 일치', leaves: ['선행사와 관계절 동사의 일치'] },
    { name: '특수 수 일치', leaves: ['a number of와 the number of', 'there 구문', '시간·거리·금액 표현'] },
    { name: '시제 일치', leaves: ['기본 시제 일치', '간접화법의 시제 변화'] },
    { name: '시제 일치의 예외', leaves: ['일반적 사실', '불변의 진리', '역사적 사실', '가정법'] },
  ]},
  { name: '명사', children: [
    { name: '명사의 종류', leaves: ['보통명사', '고유명사', '집합명사', '물질명사', '추상명사'] },
    { name: '가산·불가산명사', leaves: ['가산명사', '불가산명사', '의미에 따른 가산성 변화'] },
    { name: '명사의 복수형', leaves: ['규칙 복수형', '불규칙 복수형', '단수·복수 동형'] },
    { name: '명사의 소유격', leaves: ["'s 소유격", 'of 소유격', '이중소유격'] },
    { name: '수량 표현', leaves: ['불가산명사의 단위 표현', '수량 단위 표현'] },
    { name: '명사의 특수 용법', leaves: ['복합명사', '복수형으로 쓰이는 명사'] },
  ]},
  { name: '관사', children: [
    { name: '부정관사', leaves: ['a와 an의 구별', '불특정 대상', '대표 단수', '수량 표현'] },
    { name: '정관사', leaves: ['특정 대상', '앞서 언급한 대상', '유일한 대상', '최상급·서수'] },
    { name: '무관사', leaves: ['일반적 의미의 복수명사', '불가산명사', '식사·운동·언어'] },
    { name: '관사의 특수 용법', leaves: ['고유명사와 관사', 'the + 형용사', '관사의 위치'] },
    { name: '관사의 구별', leaves: ['a/an과 the', '정관사와 무관사', '관사에 따른 의미 변화'] },
  ]},
  { name: '대명사', children: [
    { name: '인칭대명사', leaves: ['주격', '목적격', '소유격', '소유대명사'] },
    { name: '재귀대명사', leaves: ['재귀적 용법', '강조적 용법', '관용표현'] },
    { name: '지시대명사', leaves: ['this', 'that', 'these', 'those'] },
    { name: '비인칭주어 it', leaves: ['시간', '날씨', '거리', '명암'] },
    { name: '부정대명사', leaves: ['some', 'any', 'someone', 'anyone', 'something', 'anything', 'no one', 'nothing'] },
    { name: '대용 표현', leaves: ['one', 'ones', 'that', 'those'] },
    { name: '기타 부정대명사', leaves: ['another', 'other', 'the other', 'others', 'the others'] },
    { name: '수량 대명사', leaves: ['each', 'every 관련 표현', 'all', 'both', 'either', 'neither', 'none'] },
    { name: '상호대명사', leaves: ['each other', 'one another'] },
    { name: '대명사의 일치', leaves: ['선행 명사와 대명사의 수·인칭 일치'] },
  ]},
  { name: '형용사', children: [
    { name: '형용사의 기본 용법', leaves: ['한정적 용법', '서술적 용법'] },
    { name: '형용사의 위치', leaves: ['명사 전치수식', '부정대명사 후치수식', '형용사의 어순'] },
    { name: '수량형용사', leaves: ['many', 'much', 'few', 'a few', 'little', 'a little', 'several'] },
    { name: '형용사의 구별', leaves: ['한정적 용법 전용 형용사', '서술적 용법 전용 형용사', '위치에 따른 의미 변화'] },
    { name: '형용사 특수구문', leaves: ['형용사 + to부정사', '형용사 + that절'] },
    { name: '형용사와 전치사', leaves: ['be interested in', 'be responsible for', 'be aware of 등'] },
  ]},
  { name: '부사', children: [
    { name: '부사의 종류', leaves: ['시간부사', '장소부사', '방법부사', '정도부사', '빈도부사'] },
    { name: '부사의 위치', leaves: ['빈도부사의 위치', '일반부사의 위치', '문장부사의 위치'] },
    { name: '형용사와 부사의 구별', leaves: ['명사 수식과 동사 수식', '보어와 부사', '형태가 같은 형용사·부사'] },
    { name: '혼동하기 쉬운 부사', leaves: ['hard/hardly', 'late/lately', 'near/nearly', 'high/highly', 'most/mostly'] },
    { name: '정도부사', leaves: ['very', 'too', 'enough', 'quite', 'rather', 'so'] },
    { name: '부정 의미 부사', leaves: ['hardly', 'scarcely', 'barely', 'seldom', 'rarely'] },
    { name: '접속부사', leaves: ['however', 'therefore', 'moreover', 'nevertheless', 'otherwise', 'consequently'] },
    { name: '초점부사', leaves: ['only', 'even', 'just', 'also'] },
  ]},
  { name: '특수구문', children: [
    { name: '도치구문', leaves: ['부정어 도치', '장소·방향 부사구 도치', 'only 도치', 'so/neither 도치', '양보절 도치'] },
    { name: '강조구문', leaves: ['It ~ that 강조구문', 'do/does/did 강조', '강조 재귀대명사'] },
    { name: '가주어·진주어', leaves: ['It + 형용사 + to부정사', 'It + 형용사 + that절'] },
    { name: '가목적어·진목적어', leaves: ['find/make/think + it + 목적격보어 + to부정사·that절'] },
    { name: '병렬구조', leaves: ['단어 병렬', '구 병렬', '절 병렬', '상관접속사 병렬'] },
    { name: '동격구문', leaves: ['명사와 명사의 동격', '동격의 that절', '동격의 of'] },
    { name: '생략구문', leaves: ['주어와 be동사 생략', '반복 표현 생략', '비교구문의 생략'] },
    { name: '삽입구문', leaves: ['삽입절', '삽입구'] },
    { name: '부정구문', leaves: ['전체부정', '부분부정', '이중부정', '부정 범위'] },
    { name: '존재구문', leaves: ['There is/are', 'There seems to be 등'] },
    { name: '양보 특수구문', leaves: ['형용사·명사 + as/though + 주어 + 동사'] },
  ]},
  { name: '전치사', children: [
    { name: '시간 전치사', leaves: ['at', 'on', 'in', 'for', 'during', 'since', 'until', 'by'] },
    { name: '장소 전치사', leaves: ['at', 'in', 'on', 'above', 'over', 'below', 'under', 'between', 'among'] },
    { name: '방향·이동 전치사', leaves: ['to', 'into', 'onto', 'toward', 'through', 'across', 'along', 'from'] },
    { name: '수단·방법 전치사', leaves: ['by', 'with', 'in'] },
    { name: '원인·이유 전치사', leaves: ['because of', 'due to', 'owing to', 'from'] },
    { name: '양보·대조 전치사', leaves: ['despite', 'in spite of', 'unlike'] },
    { name: '복합전치사', leaves: ['according to', 'instead of', 'in addition to', 'in terms of 등'] },
    { name: '동사와 전치사', leaves: ['depend on', 'consist of', 'contribute to 등'] },
    { name: '전치사의 목적어', leaves: ['명사', '대명사 목적격', '동명사'] },
    { name: '전치사의 구별', leaves: ['for와 during', 'by와 until', 'between과 among', 'in과 into', '전치사와 접속사'] },
  ]},
  { name: '간접의문문', children: [
    { name: '의문사가 있는 간접의문문', leaves: ['who', 'what', 'which', 'when', 'where', 'why', 'how'] },
    { name: '의문사가 없는 간접의문문', leaves: ['if', 'whether'] },
    { name: '간접의문문의 어순', leaves: ['의문사 + 주어 + 동사', '의문사가 주어인 경우'] },
    { name: '간접의문문의 특수 어순', leaves: ['think, believe, suppose, guess 등이 포함된 의문문'] },
    { name: '직접의문문과 간접의문문', leaves: ['직접의문문에서 간접의문문으로 전환', '어순 구별'] },
  ]},
  { name: '문장의 종류', children: [
    { name: '평서문', leaves: ['be동사 평서문', '일반동사 평서문', '조동사 평서문'] },
    { name: '일반의문문', leaves: ['be동사 의문문', '일반동사 의문문', '조동사 의문문'] },
    { name: '의문사 의문문', leaves: ['who', 'what', 'which', 'when', 'where', 'why', 'how'] },
    { name: '부정문', leaves: ['be동사 부정문', '일반동사 부정문', '조동사 부정문'] },
    { name: '부정의문문', leaves: ['부정의문문의 형태', '부정의문문에 대한 응답'] },
    { name: '부가의문문', leaves: ['긍정문 부가의문문', '부정문 부가의문문', '특수 부가의문문'] },
    { name: '선택의문문', leaves: ['or를 이용한 선택의문문'] },
    { name: '명령문', leaves: ['긍정명령문', '부정명령문', "Let's 구문", '명령문 + and/or'] },
    { name: '감탄문', leaves: ['What 감탄문', 'How 감탄문'] },
    { name: '화법', leaves: ['직접화법', '간접화법', '평서문 전달', '의문문 전달', '명령문 전달'] },
  ]},
];

// ─────────────────────────────────────────────────────────────────────────
// 2) 10가지 문제 유형(Layer 1) — 배치 크기는 GPT 검토에서 제시된 추천표를 반영.
// ─────────────────────────────────────────────────────────────────────────
const QUESTION_TYPES = [
  {
    code: 'fill_blank_choice', name: '빈칸 선택형', category: 'choice', batch_size: 10,
    output_schema: { type: 'object', required: ['sentence', 'choices', 'answer_index'], properties: {
      sentence: { type: 'string' }, choices: { type: 'array', minItems: 5, maxItems: 5 }, answer_index: { type: 'integer', minimum: 1, maximum: 5 },
    } },
    common_generation_rules: ['빈칸은 목표 문법 개념을 직접 묻는 자리에 위치할 것', '선택지 5개는 모두 형태가 다르고 하나만 문법적으로 성립할 것'],
    common_validation_rules: ['객관식 정답은 반드시 하나일 것', '정답 외 선택지는 모두 문법적으로 성립하지 않을 것'],
  },
  {
    code: 'wrong_usage_choice', name: '어법상 틀린 문장 찾기', category: 'choice', batch_size: 5,
    output_schema: { type: 'object', required: ['choices', 'answer_index', 'correction'], properties: {
      choices: { type: 'array', minItems: 5, maxItems: 5 }, answer_index: { type: 'integer', minimum: 1, maximum: 5 }, correction: { type: 'string' },
    } },
    common_generation_rules: ['5개 문장 중 하나만 어법상 틀리게 구성할 것', '틀린 문장은 목표 문법 개념과 직접 관련된 오류일 것'],
    common_validation_rules: ['어법상 틀린 문장은 반드시 하나여야 할 것', 'correction은 틀린 부분을 올바르게 고친 형태일 것'],
  },
  {
    code: 'correct_usage_choice', name: '어법상 맞는 문장 찾기', category: 'choice', batch_size: 5,
    output_schema: { type: 'object', required: ['choices', 'answer_index'], properties: {
      choices: { type: 'array', minItems: 5, maxItems: 5 }, answer_index: { type: 'integer', minimum: 1, maximum: 5 },
    } },
    common_generation_rules: ['5개 문장 중 하나만 어법상 맞게 구성할 것', '나머지 4개는 목표 문법 개념과 관련된 전형적인 오류를 포함할 것'],
    common_validation_rules: ['어법상 맞는 문장은 반드시 하나여야 할 것'],
  },
  {
    code: 'count_correct_choice', name: '옳은 문장의 개수 찾기', category: 'choice', batch_size: 3,
    output_schema: { type: 'object', required: ['statements', 'correctness', 'choices', 'answer_index'], properties: {
      statements: { type: 'array' }, correctness: { type: 'array' }, choices: { type: 'array' }, answer_index: { type: 'integer' },
    } },
    common_generation_rules: ['statements는 3~5개의 문장으로 구성할 것', 'correctness는 각 문장이 맞는지(true/false)를 statements와 같은 순서로 나타낼 것', 'choices는 "1개", "2개"처럼 개수를 나타내는 선택지일 것'],
    common_validation_rules: ['correctness에서 true인 개수와 answer_index가 가리키는 choices의 값이 정확히 일치할 것'],
  },
  {
    code: 'underline_usage_choice', name: '밑줄 친 부분의 쓰임이 다른 것 찾기', category: 'choice', batch_size: 5,
    output_schema: { type: 'object', required: ['sentences', 'marked_parts', 'answer_index'], properties: {
      sentences: { type: 'array', minItems: 5, maxItems: 5 }, marked_parts: { type: 'array', minItems: 5, maxItems: 5 }, answer_index: { type: 'integer', minimum: 1, maximum: 5 },
    } },
    common_generation_rules: ['marked_parts의 각 항목은 해당 sentences 문장에 실제로 포함된 문자열일 것', '5개 중 하나만 쓰임(용법)이 다르고 나머지 4개는 같은 용법일 것'],
    common_validation_rules: ['쓰임이 다른 문장은 반드시 하나여야 할 것', 'marked_parts는 모두 sentence 안에 실제로 존재하는 부분일 것'],
  },
  {
    code: 'wrong_part_choice', name: '어법상 틀린 부분 찾기', category: 'choice', batch_size: 5,
    output_schema: { type: 'object', required: ['sentence', 'marked_parts', 'answer_index', 'corrected_part'], properties: {
      sentence: { type: 'string' }, marked_parts: { type: 'array', minItems: 5, maxItems: 5 }, answer_index: { type: 'integer', minimum: 1, maximum: 5 }, corrected_part: { type: 'string' },
    } },
    common_generation_rules: ['marked_parts 5개는 한 문장 안에서 순서대로 실제로 존재하는 문자열일 것', '5개 중 하나만 어법상 틀리고 나머지 4개는 올바를 것', 'corrected_part는 틀린 부분을 올바르게 고친 형태일 것'],
    common_validation_rules: ['어법상 틀린 부분은 반드시 하나여야 할 것', 'marked_parts는 모두 sentence 안에 순서대로 실제로 존재하는 부분일 것', 'corrected_part로 교체하면 문법적으로 올바른 문장이 될 것'],
  },
  {
    code: 'error_correction_short', name: '어법 오류 수정', category: 'short', batch_size: 10,
    output_schema: { type: 'object', required: ['sentence', 'error_part', 'corrected_part'], properties: {
      sentence: { type: 'string' }, error_part: { type: 'string' }, corrected_part: { type: 'string' },
    } },
    common_generation_rules: ['error_part는 sentence 안에 실제로 포함된 문자열일 것', '오류는 목표 문법 개념과 직접 관련될 것'],
    common_validation_rules: ['corrected_part로 교체하면 문법적으로 올바른 문장이 될 것'],
  },
  {
    code: 'form_change_short', name: '어형 변환', category: 'short', batch_size: 10,
    output_schema: { type: 'object', required: ['sentence', 'given_word', 'model_answers'], properties: {
      sentence: { type: 'string' }, given_word: { type: 'string' }, model_answers: { type: 'array', minItems: 1 },
    } },
    common_generation_rules: ['given_word는 sentence의 빈칸에 들어갈 원형(기본형) 단어일 것', 'model_answers는 given_word를 목표 문법 형태로 바꾼 정답(들)일 것'],
    common_validation_rules: ['model_answers의 모든 항목이 문법적으로 올바른 형태일 것'],
  },
  {
    code: 'sentence_transform_essay', name: '문장 전환', category: 'essay', batch_size: 5,
    output_schema: { type: 'object', required: ['original_sentence', 'instruction', 'model_answers'], properties: {
      original_sentence: { type: 'string' }, instruction: { type: 'string' }, model_answers: { type: 'array', minItems: 1 },
    } },
    common_generation_rules: ['instruction은 어떤 문법 형태로 전환해야 하는지 명확히 지시할 것', 'model_answers는 원문과 의미가 보존된 전환 결과일 것'],
    common_validation_rules: ['model_answers가 목표 문법 형태를 정확히 반영할 것', '원문과 의미가 달라지지 않을 것'],
  },
  {
    code: 'conditional_writing_essay', name: '조건 영작', category: 'essay', batch_size: 5,
    output_schema: { type: 'object', required: ['korean_sentence', 'conditions', 'model_answers'], properties: {
      korean_sentence: { type: 'string' }, conditions: { type: 'array', minItems: 1 }, given_words: { type: 'array' }, model_answers: { type: 'array', minItems: 1 },
    } },
    common_generation_rules: ['conditions는 반드시 지켜야 하는 문법적 제약(예: "현재분사를 사용할 것")을 명시할 것', 'model_answers는 모든 conditions를 만족하는 영작 정답(들)일 것'],
    common_validation_rules: ['model_answers가 conditions에 명시된 문법 형태를 모두 포함할 것', '한국어 문장의 의미를 정확히 반영할 것'],
  },
];

// ─────────────────────────────────────────────────────────────────────────
// 3) 학년(중1~고3) / 난이도(하/중/상) 프로필 — GPT 검토 2차 피드백의 "Version B" 표 반영.
//    학년 기준은 이후 "학습 수준 UI GPT 피드백"에서 제시된 구체화된 표로 재조정.
//    (공식 교육과정 분류가 아니라 AI 출제를 위한 초기 설정 추천값)
// ─────────────────────────────────────────────────────────────────────────
const GRADE_PROFILES = [
  { code: 'g1', name: '중1', vocab_level: '기초 생활 어휘', sentence_criteria: '짧은 단문 중심' },
  { code: 'g2', name: '중2', vocab_level: '기본 교과 어휘', sentence_criteria: '단문 및 기본 복문' },
  { code: 'g3', name: '중3', vocab_level: '중학교 심화 어휘', sentence_criteria: '다양한 복문' },
  { code: 'h1', name: '고1', vocab_level: '고등학교 기본 어휘', sentence_criteria: '다양한 절과 수식 구조' },
  { code: 'h2', name: '고2', vocab_level: '고등학교 심화 어휘', sentence_criteria: '복합적인 수식 및 종속절' },
  { code: 'h3', name: '고3', vocab_level: '수능 수준 어휘', sentence_criteria: '복합적인 구문 및 추상적 표현' },
];
const DIFFICULTY_PROFILES = [
  { code: 'low', name: '하', judgment_criteria: '직접적', clue_criteria: '명확함', distractor_criteria: '쉽게 구별', structure_criteria: '단순', concept_scope: '기본 용법' },
  { code: 'mid', name: '중', judgment_criteria: '응용', clue_criteria: '일부 간접적', distractor_criteria: '혼동 가능', structure_criteria: '복합', concept_scope: '응용 용법' },
  { code: 'high', name: '상', judgment_criteria: '복합적', clue_criteria: '정교한 판단 필요', distractor_criteria: '유사 문법 형태', structure_criteria: '복잡한 수식 및 절', concept_scope: '예외 및 혼동 개념' },
];

// ─────────────────────────────────────────────────────────────────────────
// 4) 핵심 문법 태그 — "내신 핵심 문법 빠른 선택" 14개(사용자 제공 목록 그대로).
//    csat(수능 핵심 문법)은 플랜 합의대로 메커니즘만 열어두고 목록은 비워둔다.
// ─────────────────────────────────────────────────────────────────────────
const TAGS = [
  { code: 'school_exam', name: '내신 핵심 문법' },
  { code: 'csat', name: '수능 핵심 문법' },
];
// 각 문자열은 타오노미 안의 정확한 노드 이름(대/중/소분류 아무 depth나 가능)과 정확히 일치해야 한다.
const SCHOOL_EXAM_TAG_TARGETS = [
  '사역동사', '지각동사', '준사역동사', '가주어·진주어', '가목적어·진목적어',
  'with 분사구문', '병렬구조', '전치사와 접속사', '동격의 that절',
  '관계대명사 what', '부분부정', '비교 관용표현', '조동사 완료형', '부정대명사',
];

// ─────────────────────────────────────────────────────────────────────────
// 5) 개념별 상세 규칙(Layer 2) — 사용자가 직접 예시로 제공한 개념만 상세 작성.
//    나머지 모든 리프는 아래 genericConceptRule()로 기본값을 생성한다.
// ─────────────────────────────────────────────────────────────────────────
function genericConceptRule(leafName) {
  return {
    definition: `${leafName} 관련 문법 개념`,
    target_forms: [],
    generation_conditions: [
      '문법적으로 정확한 문장을 구성할 것',
      '목표 문법 개념이 명확히 드러나는 문맥을 제공할 것',
      '정답 외 선택지가 성립하지 않는 명확한 근거가 있을 것',
    ],
    allowed_patterns: [], forbidden_patterns: [], common_errors: [], confusing_concepts: [],
    validation_conditions: ['객관식 정답은 반드시 하나일 것', '목표 문법 개념과 정답이 일치할 것'],
    examples: [], version: 1,
  };
}

// key: [대분류, 중분류, 소분류] 경로(exact match) → rule
const DETAILED_CONCEPT_RULES = [
  {
    path: ['관계사', '관계대명사', '주격 관계대명사'],
    rule: {
      definition: '관계절에서 주어 역할을 하는 관계대명사',
      target_forms: ['who', 'which', 'that'],
      generation_conditions: ['명시적인 선행사가 존재해야 한다.', '관계대명사가 관계절의 주어 역할을 해야 한다.'],
      allowed_patterns: [],
      forbidden_patterns: ['관계절 내부에 별도의 주어가 존재하는 구조', 'who와 that이 모두 정답이 되는 선택지 구성', 'which와 that이 모두 정답이 되는 선택지 구성'],
      common_errors: ['주격 관계대명사와 목적격 관계대명사의 혼동', '주격 관계대명사의 잘못된 생략'],
      confusing_concepts: ['목적격 관계대명사'],
      validation_conditions: ['객관식 정답은 반드시 하나여야 한다.', '선행사와 관계절 동사의 수가 일치해야 한다.', '관계대명사가 실제로 주어 역할을 해야 한다.'],
      examples: [], version: 1,
    },
  },
  {
    path: ['관계사', '관계대명사', '목적격 관계대명사'],
    rule: {
      definition: '관계절에서 목적어 역할을 하는 관계대명사',
      target_forms: ['whom', 'who', 'which', 'that'],
      generation_conditions: ['명시적인 선행사가 존재해야 한다.', '관계대명사가 관계절의 목적어 역할을 해야 한다.', '목적격 관계대명사는 생략 가능하다는 점을 선택지 구성에 반영할 수 있다.'],
      allowed_patterns: [],
      forbidden_patterns: ['관계절 내부에 목적어가 중복으로 존재하는 구조', 'whom과 who가 모두 자연스러운 상황에서 복수 정답이 되는 선택지 구성'],
      common_errors: ['목적격 관계대명사와 주격 관계대명사의 혼동', '목적격 관계대명사 뒤에 불필요한 목적어를 중복 배치하는 오류'],
      confusing_concepts: ['주격 관계대명사'],
      validation_conditions: ['객관식 정답은 반드시 하나여야 한다.', '관계대명사가 실제로 목적어 역할을 해야 한다.', '선행사가 명확해야 한다.'],
      examples: [], version: 1,
    },
  },
  {
    path: ['관계사', '관계대명사', '소유격 관계대명사'],
    rule: {
      definition: '선행사와 관계절 명사 사이의 소유 관계를 나타내는 관계대명사',
      target_forms: ['whose'],
      generation_conditions: ['whose 뒤에는 반드시 명사가 와야 한다.', '선행사와 whose 뒤 명사 사이에 소유 관계가 성립해야 한다.'],
      allowed_patterns: [],
      forbidden_patterns: ['whose 뒤에 명사 없이 동사나 형용사가 오는 구조', '소유 관계가 아닌 문맥에서 whose를 사용하는 구성'],
      common_errors: ["whose를 who's(who is의 축약형)와 혼동", '소유격 관계대명사 자리에 주격·목적격 관계대명사를 사용하는 오류'],
      confusing_concepts: ['주격 관계대명사', '목적격 관계대명사'],
      validation_conditions: ['객관식 정답은 반드시 하나여야 한다.', 'whose 뒤 명사와 선행사의 소유 관계가 명확해야 한다.'],
      examples: [], version: 1,
    },
  },
  {
    path: ['관계사', '관계대명사 that', 'that을 선호하는 경우'],
    rule: {
      definition: '관계대명사 that을 다른 관계대명사보다 우선적으로 사용해야 하는 환경',
      target_forms: ['that'],
      generation_conditions: ['선행사에 서수·최상급·all/every/no/the only/the same 등의 한정어가 포함된 경우를 활용할 것', '선행사가 사람과 사물을 모두 포함하는 경우를 활용할 것'],
      allowed_patterns: [],
      forbidden_patterns: ['that을 선호하는 환경에서 who/which만 정답으로 처리하는 구성', '계속적 용법(콤마 + 관계대명사)에 that을 사용하는 구성'],
      common_errors: ['that을 선호하는 환경을 인지하지 못하고 who/which를 사용하는 오류', '계속적 용법에 실수로 that을 사용하는 오류'],
      confusing_concepts: ['주격 관계대명사', '목적격 관계대명사'],
      validation_conditions: ['객관식 정답은 반드시 하나여야 한다.', '선행사의 한정어 조건이 명확히 드러나야 한다.'],
      examples: [], version: 1,
    },
  },
  {
    path: ['관계사', '관계대명사 what', 'what의 기본 용법'],
    rule: {
      definition: "선행사를 포함하는 관계대명사로 '~하는 것'의 의미를 나타내는 what",
      target_forms: ['what'],
      generation_conditions: ['what이 이끄는 절이 명사절(주어·목적어·보어)로 기능해야 한다.', '문장에 what의 선행사가 별도로 존재하지 않아야 한다.'],
      allowed_patterns: [],
      forbidden_patterns: ['선행사가 명시된 문맥에서 what을 사용하는 구성', 'that으로 바꿔도 의미가 그대로 성립하는 모호한 선택지 구성'],
      common_errors: ['선행사가 있는 자리에 what을 사용하는 오류', 'what과 that(관계대명사/접속사)의 혼동'],
      confusing_concepts: ['관계대명사 that'],
      validation_conditions: ['객관식 정답은 반드시 하나여야 한다.', 'what이 이끄는 절이 완전한 명사절 역할을 해야 한다.'],
      examples: [], version: 1,
    },
  },
  {
    // 사용자가 AI 생성 로직 설계 예시로 직접 제공한 규칙(완료수동분사) — 필드명만 스키마에 맞게 변환.
    path: ['분사구문', '완료분사구문', 'having been + p.p.'],
    rule: {
      definition: '완료 시점의 수동 의미를 나타내는 분사구문 (having been + p.p.)',
      target_forms: ['having been + p.p.'],
      generation_conditions: ['분사의 의미상 주어와 동사는 수동 관계일 것', '분사의 동작이 주절의 동작보다 앞설 것', '선행 동작을 판단할 수 있는 문맥을 제공할 것', '다른 선택지가 문법적으로 성립하지 않을 것'],
      allowed_patterns: [],
      forbidden_patterns: ['V-ing 형태가 정답과 혼동되는 선택지 구성', 'having + p.p. 형태가 정답과 혼동되는 선택지 구성', 'being + p.p. 형태가 정답과 혼동되는 선택지 구성'],
      common_errors: [],
      confusing_concepts: ['능동·수동 분사구문', 'having + p.p.'],
      validation_conditions: ['정답은 반드시 하나일 것', '목표 문법 개념과 정답이 일치할 것', '의미상 주어가 명확할 것'],
      examples: [], version: 1,
    },
  },
];

// ─────────────────────────────────────────────────────────────────────────
// 6) 호환성 예외 — "기본 지원 + 예외 목록" 방식. 사용자가 제공한 호환성 표에서
//    실제로 X(미지원)로 명시된 조합만 등록한다(△는 "지원하되 비추천" 수준이라 생략).
// ─────────────────────────────────────────────────────────────────────────
const COMPAT_EXCEPTIONS = [
  { path: ['관사', '부정관사', 'a와 an의 구별'], blockedTypes: ['form_change_short', 'sentence_transform_essay'] },
  ...['for와 during', 'by와 until', 'between과 among', 'in과 into', '전치사와 접속사'].map(leaf => ({
    path: ['전치사', '전치사의 구별', leaf], blockedTypes: ['form_change_short'],
  })),
];

// ─────────────────────────────────────────────────────────────────────────
// 실행
// ─────────────────────────────────────────────────────────────────────────
async function upsertChunked(table, rows, onConflict) {
  const CHUNK = 500;
  for (let i = 0; i < rows.length; i += CHUNK) {
    const { error } = await db.from(table).upsert(rows.slice(i, i + CHUNK), { onConflict });
    if (error) throw new Error(`[${table}] upsert 실패: ${error.message}`);
  }
}

async function main() {
  console.log('1) 대분류 upsert...');
  const majorRows = TAXONOMY.map((major, mi) => ({
    code: `g${String(mi + 1).padStart(2, '0')}`,
    name: major.name, depth: 1, is_generatable: false, sort_order: mi,
  }));
  await upsertChunked('grammar_categories', majorRows, 'code');
  const { data: majorsInDb } = await db.from('grammar_categories').select('id, code').in('code', majorRows.map(r => r.code));
  const majorIdByCode = Object.fromEntries(majorsInDb.map(r => [r.code, r.id]));

  console.log('2) 중분류 upsert...');
  const mediumRows = [];
  TAXONOMY.forEach((major, mi) => {
    const majorCode = `g${String(mi + 1).padStart(2, '0')}`;
    major.children.forEach((medium, medi) => {
      mediumRows.push({
        code: `${majorCode}_${String(medi + 1).padStart(2, '0')}`,
        parent_id: majorIdByCode[majorCode],
        name: medium.name, depth: 2, is_generatable: false, sort_order: medi,
      });
    });
  });
  await upsertChunked('grammar_categories', mediumRows, 'code');
  const { data: mediumsInDb } = await db.from('grammar_categories').select('id, code').in('code', mediumRows.map(r => r.code));
  const mediumIdByCode = Object.fromEntries(mediumsInDb.map(r => [r.code, r.id]));

  console.log('3) 소분류(leaf) upsert...');
  const leafRows = [];
  // 조회 편의를 위해 [대분류명, 중분류명, 소분류명] 경로 → leaf code 매핑도 함께 만든다.
  const leafCodeByPath = {};
  // 이름 기준 조회용(태그 매칭) — 모든 깊이의 노드를 이름으로 찾을 수 있게 전부 모아둔다.
  const nodeNameToCode = {};
  TAXONOMY.forEach((major, mi) => {
    const majorCode = `g${String(mi + 1).padStart(2, '0')}`;
    nodeNameToCode[major.name] = majorCode;
    major.children.forEach((medium, medi) => {
      const mediumCode = `${majorCode}_${String(medi + 1).padStart(2, '0')}`;
      nodeNameToCode[medium.name] = mediumCode;
      medium.leaves.forEach((leafName, li) => {
        const leafCode = `${mediumCode}_${String(li + 1).padStart(2, '0')}`;
        nodeNameToCode[leafName] = leafCode;
        leafCodeByPath[`${major.name}>${medium.name}>${leafName}`] = leafCode;
        leafRows.push({
          code: leafCode, parent_id: mediumIdByCode[mediumCode],
          name: leafName, depth: 3, is_generatable: true, sort_order: li,
        });
      });
    });
  });
  await upsertChunked('grammar_categories', leafRows, 'code');
  const { data: allCatsInDb } = await db.from('grammar_categories').select('id, code, name, depth').order('depth', { ascending: true });
  const idByCode = Object.fromEntries(allCatsInDb.map(r => [r.code, r.id]));
  // 이름이 서로 다른 depth에서 우연히 겹치는 경우(예: "사역동사"가 문장의 형식의 중분류이면서
  // 부정사>원형부정사의 소분류로도 등장) depth가 얕은(더 상위) 쪽을 의도된 태그 대상으로 우선한다.
  const idByName = {};
  for (const r of allCatsInDb) if (!(r.name in idByName)) idByName[r.name] = r.id;

  console.log('4) 문제 유형(10종) upsert...');
  await upsertChunked('grammar_question_types', QUESTION_TYPES.map((t, i) => ({ ...t, sort_order: i })), 'code');

  console.log('5) 학년/난이도 프로필 upsert...');
  await upsertChunked('grammar_grade_profiles', GRADE_PROFILES.map((g, i) => ({ ...g, sort_order: i })), 'code');
  await upsertChunked('grammar_difficulty_profiles', DIFFICULTY_PROFILES.map((d, i) => ({ ...d, sort_order: i })), 'code');

  console.log('6) 태그 upsert...');
  await upsertChunked('grammar_tags', TAGS.map((t, i) => ({ ...t, sort_order: i })), 'code');
  const { data: tagsInDb } = await db.from('grammar_tags').select('id, code').in('code', TAGS.map(t => t.code));
  const tagIdByCode = Object.fromEntries(tagsInDb.map(t => [t.code, t.id]));

  console.log('7) school_exam 태그 연결...');
  const schoolExamTagId = tagIdByCode['school_exam'];
  const categoryTagRows = [];
  for (const targetName of SCHOOL_EXAM_TAG_TARGETS) {
    const categoryId = idByName[targetName];
    if (!categoryId) { console.warn(`  ⚠ 태그 대상 "${targetName}"을 찾지 못했습니다.`); continue; }
    categoryTagRows.push({ category_id: categoryId, tag_id: schoolExamTagId });
  }
  if (categoryTagRows.length > 0) {
    const { error } = await db.from('grammar_category_tags').upsert(categoryTagRows, { onConflict: 'category_id,tag_id' });
    if (error) throw new Error(`grammar_category_tags upsert 실패: ${error.message}`);
  }
  console.log(`  → ${categoryTagRows.length}/${SCHOOL_EXAM_TAG_TARGETS.length}개 연결 완료`);

  console.log('8) 호환성 예외 upsert...');
  const compatRows = [];
  for (const ex of COMPAT_EXCEPTIONS) {
    const leafCode = leafCodeByPath[ex.path.join('>')];
    const categoryId = leafCode ? idByCode[leafCode] : null;
    if (!categoryId) { console.warn(`  ⚠ 호환성 예외 대상 경로 "${ex.path.join(' > ')}"를 찾지 못했습니다.`); continue; }
    for (const type of ex.blockedTypes) {
      compatRows.push({ category_id: categoryId, question_type: type, is_supported: false });
    }
  }
  if (compatRows.length > 0) {
    await upsertChunked('grammar_category_question_types', compatRows, 'category_id,question_type');
  }
  console.log(`  → ${compatRows.length}개 예외 등록 완료`);

  console.log('9) 개념 규칙(Layer 2) — 없으면 insert, 있으면 보존...');
  const { data: existingRules } = await db.from('grammar_concept_rules').select('category_id');
  const existingRuleCategoryIds = new Set((existingRules ?? []).map(r => r.category_id));

  const detailedByLeafCode = {};
  for (const d of DETAILED_CONCEPT_RULES) {
    const leafCode = leafCodeByPath[d.path.join('>')];
    if (!leafCode) { console.warn(`  ⚠ 상세 규칙 대상 경로 "${d.path.join(' > ')}"를 찾지 못했습니다.`); continue; }
    detailedByLeafCode[leafCode] = d.rule;
  }

  const newRuleRows = [];
  for (const leafRow of leafRows) {
    const categoryId = idByCode[leafRow.code];
    if (existingRuleCategoryIds.has(categoryId)) continue; // 이미 있으면 절대 덮어쓰지 않음(수기 개선 보존)
    const rule = detailedByLeafCode[leafRow.code] ?? genericConceptRule(leafRow.name);
    newRuleRows.push({ category_id: categoryId, ...rule });
  }
  if (newRuleRows.length > 0) {
    const CHUNK = 500;
    for (let i = 0; i < newRuleRows.length; i += CHUNK) {
      const { error } = await db.from('grammar_concept_rules').insert(newRuleRows.slice(i, i + CHUNK));
      if (error) throw new Error(`grammar_concept_rules insert 실패: ${error.message}`);
    }
  }
  console.log(`  → 신규 ${newRuleRows.length}건 insert (기존 ${existingRuleCategoryIds.size}건은 보존)`);

  console.log('완료.');
  console.log(`대분류 ${majorRows.length} / 중분류 ${mediumRows.length} / 소분류 ${leafRows.length}`);
}

main().catch(e => { console.error(e); process.exit(1); });
