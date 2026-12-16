// 문법 문제 생성 기능의 초기 데이터 시드 스크립트.
// 구조 데이터(카테고리/태그/유형/프로필/호환성)는 code 기준 upsert — 재실행해도 안전.
// 콘텐츠 데이터(grammar_concept_rules)는 "없으면 insert, 있으면 보존" — 운영 중 손으로
// 다듬은 규칙이 재시드로 덮어써지지 않게 한다. 이 스크립트는 (다른 throwaway 스크립트와
// 달리) 버전관리에 보존한다 — 신규 개념 추가 시 다시 실행해야 하기 때문.
//
// 실행: node scripts/seed-grammar-categories.mjs

import { readFileSync } from 'fs';
import { createClient } from '@supabase/supabase-js';
import { MAJOR_CATEGORY_RULES } from './grammar-major-rules.mjs';
import { RULES as TENSE_RULES } from './grammar-concept-rules/g02-tense.mjs';
import { RULES as MODALS_RULES } from './grammar-concept-rules/g03-modals.mjs';
import { RULES as PASSIVE_RULES } from './grammar-concept-rules/g04-passive.mjs';
import { RULES as INFINITIVES_RULES } from './grammar-concept-rules/g05-infinitives.mjs';
import { RULES as GERUNDS_RULES } from './grammar-concept-rules/g06-gerunds.mjs';
import { RULES as PARTICIPLES_RULES } from './grammar-concept-rules/g07-participles.mjs';
import { RULES as PARTICIPIAL_CLAUSES_RULES } from './grammar-concept-rules/g08-participial-clauses.mjs';
import { RULES as RELATIVES_RULES } from './grammar-concept-rules/g09-relatives.mjs';
import { RULES as INDIRECT_QUESTIONS_RULES } from './grammar-concept-rules/g21-indirect-questions.mjs';
import { RULES as NOUNS_RULES } from './grammar-concept-rules/g14-nouns.mjs';
import { RULES as ARTICLES_RULES } from './grammar-concept-rules/g15-articles.mjs';
import { RULES as ADJECTIVES_RULES } from './grammar-concept-rules/g17-adjectives.mjs';
import { RULES as SENTENCE_PATTERNS_RULES } from './grammar-concept-rules/g01-sentence-patterns.mjs';
import { RULES as CONJUNCTIONS_RULES } from './grammar-concept-rules/g10-conjunctions.mjs';
import { RULES as SUBJUNCTIVE_RULES } from './grammar-concept-rules/g11-subjunctive.mjs';
import { RULES as COMPARATIVES_RULES } from './grammar-concept-rules/g12-comparatives.mjs';
import { RULES as AGREEMENT_RULES } from './grammar-concept-rules/g13-agreement.mjs';
import { RULES as PRONOUNS_RULES } from './grammar-concept-rules/g16-pronouns.mjs';
import { RULES as ADVERBS_RULES } from './grammar-concept-rules/g18-adverbs.mjs';
import { RULES as SPECIAL_STRUCTURES_RULES } from './grammar-concept-rules/g19-special-structures.mjs';
import { RULES as PREPOSITIONS_RULES } from './grammar-concept-rules/g20-prepositions.mjs';
import { RULES as SENTENCE_TYPES_RULES } from './grammar-concept-rules/g22-sentence-types.mjs';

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
    common_validation_rules: ['쓰임이 다른 문장은 반드시 하나여야 할 것', 'marked_parts는 모두 sentence 안에 실제로 존재하는 부분일 것', '밑줄 친 부분의 문법적 기능·용법 차이가 명확해야 하며, 문법적으로 허용되는 표현을 오답으로 처리하거나 의미 해석에 논란이 있는 비교 대상을 정답으로 강제하지 말 것'],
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
    common_generation_rules: [
      'error_part는 sentence 안에 실제로 포함된 문자열일 것', '오류는 목표 문법 개념과 직접 관련될 것',
      '오류를 제외한 나머지 문장 부분은 자연스러운 표준 영어 표현으로 구성할 것. 오류를 만들기 위해 부자연스럽거나 어색한 문장을 구성하지 말 것.',
      '특정 문법 구조로만 정답이 성립하도록 설계하는 경우, 그 구조가 문장 맥락이나 단서에서 분명히 드러나도록 구성할 것(학생에게 별도로 알려주지 않은 조건을 전제로 하지 말 것).',
    ],
    common_validation_rules: [
      'corrected_part로 교체하면 문법적으로 올바른 문장이 될 것',
      '지정된 문법 개념 이외의 다른 방법으로 고쳐도 문법적으로 올바른 문장이 될 수 있는지 확인하고, 그런 경우 문제의 정답이 모호해지지 않는지 판단할 것.',
      '오류를 만들기 위해 지나치게 부자연스러운 문장이 되지 않았는지 확인할 것.',
    ],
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
    // 발문(instruction)은 서버가 고정 문구로 덮어쓰므로 AI에게 요청하지 않는다 — 세부 지시는
    // conditions(배열)에, 밑줄 표시가 필요한 부분은 target_phrases(원문 그대로의 부분 문자열
    // 배열, 해당 없으면 생략 가능)에 담는다.
    output_schema: { type: 'object', required: ['original_sentence', 'conditions', 'model_answers'], properties: {
      original_sentence: { type: 'string' }, conditions: { type: 'array', minItems: 1 },
      target_phrases: { type: 'array' }, model_answers: { type: 'array', minItems: 1 },
    } },
    // conditions는 AI 내부 출제 규칙이 아니라 학생에게 실제로 배부되는 시험지 조건이다.
    // 국내 내신 시험지/학원 교재의 간결한 조건문 문체를 따르도록 스타일 규칙을 명시한다
    // (GPT 피드백 "서술형 출제 조건 자연스러움 개선" 기준) — 정답 생성 과정을 단계별로
    // 설명하는 장황한 "AI 내부 프롬프트형" 조건문을 금지하고, 표준 조건 표현을 우선한다.
    common_generation_rules: [
      'conditions는 학생에게 실제로 배부하는 시험지의 조건이다. 정답을 만드는 과정을 단계별로 설명하지 말고, 지켜야 할 핵심 조건만 간결하게 제시할 것.',
      '국내 중·고등학교 내신 시험에서 일반적으로 사용하는 문법 용어를 우선 사용하고, 문법 구조를 풀어서 길게 설명하지 말 것.',
      '위에 제공된 문법 개념별 상세 규칙(정의, 핵심 구조, 출제 규칙 등)은 AI가 문제를 만들 때 참고하는 내부 기준이다. 그 문구를 conditions에 그대로 옮기거나 풀어쓰지 말 것.',
      '조건은 1~3개를 기본으로 하되, 출제 특성상 필요하면 4개 이상도 허용한다. 각 조건은 15~45자 내외로 간결하게 작성하고, 글자 수를 맞추려고 정답 판단에 필요한 정보를 생략하지 말 것.',
      '조건의 종결 표현은 "~할 것/~쓸 것/~사용할 것"으로 통일하고, 한 문항 안에서 "~하세요/~하시오" 등과 혼용하지 말 것.',
      '정답을 구성하는 모든 문장 성분과 어순, 품사 전환 과정을 조건에서 단계별로 설명하지 말 것. 예) 금지: "각 동사 뒤에 직접목적어 전체를 먼저 쓰고, 이어서 알맞은 전치사와 원문의 간접목적어를 쓰시오." 권장: "밑줄 친 부분을 각각 3형식으로 바꿔 쓸 것."',
      '다음과 같은 간결한 표준 조건 표현을 우선 활용하되, 기계적으로 반복하지 말고 실제 출제 개념과 문항 특성에 맞게 적용할 것: "○○을 사용할 것", "○○ 구문을 사용할 것", "비교급/최상급을 사용할 것", "밑줄 친 부분을 ○○형으로 바꿔 쓸 것", "수동태로 쓸 것", "한 문장으로 쓸 것", "원문의 의미를 유지할 것", "원문의 시제를 유지할 것".',
      '전환해야 하는 문법 구조는 조건에 간결하게 명시하되, 변경하지 않아야 할 부분을 하나씩 나열하지 말 것. 정답의 의미가 달라지거나 여러 해석이 가능한 전환 구조는 피할 것.',
      '난이도 하에서는 필요한 경우 기본 문법 형태나 시작 어구를 직접 제시할 수 있다. 난이도 중에서는 핵심 문법 조건만 제공하고 구체적인 어순·형태 변화는 학생이 판단하게 한다. 난이도 상에서는 평가 대상 문법 구문 중심으로만 조건을 구성하고 세부 구성 방법은 알려주지 않는다. 단순히 조건 개수를 늘리거나 조건문을 길게 써서 난이도를 높이지 말 것.',
      'target_phrases는 전환 대상이 원문 안의 특정 어구(들)로 명확히 식별되는 경우에만, 그 어구를 원문에 있는 그대로 포함할 것(복합적인 절 재구성 등 특정 어구로 지목하기 어려운 경우 생략 가능)',
      'model_answers는 원문과 의미가 보존된 전환 결과일 것',
    ],
    common_validation_rules: [
      'model_answers가 목표 문법 형태를 정확히 반영할 것', '원문과 의미가 달라지지 않을 것',
      'target_phrases를 포함한 경우 원문에 실제로 존재하는 부분 문자열일 것',
      'conditions가 자연스럽고 간결한 학생용 시험 조건 문체로 작성되었는지 확인할 것. 정답 작성 과정을 단계별로 설명하거나, 동일한 조건이 중복되거나, 내부 출제 규칙 문구가 그대로 노출된 경우 불합격 처리할 것.',
      '정답 판단에 필요한 필수 조건이 누락되지 않았는지, model_answers가 conditions를 모두 충족하는지 확인할 것. 조건을 충족하면서도 출제 대상 문법을 사용하지 않고 작성 가능한 문제가 되지 않는지 확인할 것.',
      '학생에게 공개된 conditions에 없는 내부 전용 기준만을 근거로 문법적으로 타당한 답안을 오답 처리하지 말 것.',
    ],
  },
  {
    code: 'conditional_writing_essay', name: '조건 영작', category: 'essay', batch_size: 5,
    // 발문은 서버가 고정 문구로 덮어쓴다. given_words를 필수로 요구해 "주어진 단어" 발문과
    // 실제 단어 목록이 어긋나는 일(단어 목록 없이 조건만 있는 경우)을 막는다.
    // use_all_given_words/allow_word_form_change/allow_extra_words는 선택적 불리언 —
    // "제시어를 모두 사용할 것" 같은 공통 조건을 AI가 매번 다른 문장으로 쓰지 않고, 서버가
    // 이 값을 보고 고정된 표준 문구를 conditions에 덧붙인다(GPT 피드백 "구조화된 설정값
    // 기반 표준 문구 출력" 기준). 값이 없거나 false면 아무 것도 덧붙이지 않는다.
    output_schema: { type: 'object', required: ['korean_sentence', 'conditions', 'given_words', 'model_answers'], properties: {
      korean_sentence: { type: 'string' }, conditions: { type: 'array', minItems: 1 }, given_words: { type: 'array', minItems: 1 }, model_answers: { type: 'array', minItems: 1 },
      use_all_given_words: { type: 'boolean' }, allow_word_form_change: { type: 'boolean' }, allow_extra_words: { type: 'boolean' },
    } },
    common_generation_rules: [
      'conditions는 학생에게 실제로 배부하는 시험지의 조건이다. 정답을 만드는 과정을 단계별로 설명하지 말고, 반드시 지켜야 할 문법적 제약만 간결하게 제시할 것(예: "현재분사를 사용할 것").',
      '국내 중·고등학교 내신 시험에서 일반적으로 사용하는 문법 용어를 우선 사용하고, 문법 구조를 풀어서 길게 설명하지 말 것.',
      '위에 제공된 문법 개념별 상세 규칙(정의, 핵심 구조, 출제 규칙 등)은 AI가 문제를 만들 때 참고하는 내부 기준이다. 그 문구를 conditions에 그대로 옮기거나 풀어쓰지 말 것.',
      '조건은 1~3개를 기본으로 하되, 출제 특성상 필요하면 4개 이상도 허용한다. 각 조건은 15~45자 내외로 간결하게 작성하고, 글자 수를 맞추려고 정답 판단에 필요한 정보를 생략하지 말 것.',
      '조건의 종결 표현은 "~할 것/~쓸 것/~사용할 것"으로 통일하고, 한 문항 안에서 "~하세요/~하시오" 등과 혼용하지 말 것.',
      'conditions에서 문장 성분이나 어순을 단계별로 설명하지 말 것. 예) 금지: "노래 실력의 변화는 sing을 수식하는 well의 불규칙 비교급을 and로 반복하여 나타낼 것." 권장: "「비교급 + and + 비교급」 구문을 사용할 것."',
      '다음과 같은 간결한 표준 조건 표현을 우선 활용하되, 기계적으로 반복하지 말고 실제 출제 개념과 문항 특성에 맞게 적용할 것: "○○을 사용할 것", "○○ 구문을 사용할 것", "○○으로 시작할 것".',
      '"제시어를 모두 사용할 것/필요시 제시어의 형태를 바꿀 것/필요한 단어를 추가할 수 있음"은 conditions에 직접 문장으로 쓰지 말고, 실제로 이 문항에 해당하는 것만 use_all_given_words/allow_word_form_change/allow_extra_words 불리언으로 표시할 것(해당 없으면 생략하거나 false).',
      'korean_sentence는 자연스러운 한국어 문장으로 작성하고, conditions에서 그 의미를 불필요하게 반복하지 말 것.',
      '난이도 하에서는 필요한 경우 기본 문법 형태나 시작 어구를 직접 제시할 수 있다. 난이도 중에서는 핵심 문법 조건만 제공하고 구체적인 어순·형태 변화는 학생이 판단하게 한다. 난이도 상에서는 평가 대상 문법 구문과 필수 표현 중심으로만 조건을 구성하고 세부 구성 방법은 알려주지 않는다. 단순히 조건 개수를 늘리거나 조건문을 길게 써서 난이도를 높이지 말 것.',
      'given_words는 영작에 실제로 사용해야 하는 단어·어구 목록을 빠짐없이 제시할 것(단어 목록 없이 조건만 제시하지 말 것)',
      'model_answers는 모든 conditions를 만족하고 given_words를 모두 활용한(필요시 형태 변형) 영작 정답(들)일 것',
    ],
    common_validation_rules: [
      'model_answers가 conditions에 명시된 문법 형태를 모두 포함할 것', 'model_answers가 given_words를 모두 활용했을 것(형태 변형 허용)', '한국어 문장의 의미를 정확히 반영할 것',
      'conditions가 자연스럽고 간결한 학생용 시험 조건 문체로 작성되었는지 확인할 것. 정답 작성 과정을 단계별로 설명하거나, 동일한 조건이 중복되거나, 내부 출제 규칙 문구가 그대로 노출된 경우 불합격 처리할 것.',
      '"제시어를 모두 사용할 것" 등 공통 조건에 해당하는 내용이 conditions에 자유 문장으로 중복 서술되어 있지 않은지 확인할 것(해당 불리언 값으로만 표시되어야 함).',
      '정답 판단에 필요한 필수 조건이 누락되지 않았는지, given_words와 conditions 사이에 충돌이 없는지 확인할 것.',
      '학생에게 공개된 conditions/given_words에 없는 내부 전용 기준만을 근거로 문법적으로 타당한 답안을 오답 처리하지 말 것.',
    ],
  },
];

// ─────────────────────────────────────────────────────────────────────────
// 3) 학년(중1~고3) / 난이도(하/중/상) 프로필 — GPT 검토 2차 피드백의 "Version B" 표 반영.
//    학년 기준은 이후 "학습 수준 UI GPT 피드백"에서 제시된 구체화된 표로 재조정.
//    (공식 교육과정 분류가 아니라 AI 출제를 위한 초기 설정 추천값)
// ─────────────────────────────────────────────────────────────────────────
// CEFR 수준·권장 단어 수·세부 규칙은 공식 교육과정 통계가 아니라, AI 출제 품질을 일관되게
// 제어하기 위해 콘에듀가 설계한 초기 운영 기준이다(GPT 피드백 기반). 문장 길이는 강제 제한이
// 아니라 목표 범위 — 실제 생성 결과를 비교하며 조정하는 것을 전제로 한다.
const GRADE_PROFILES = [
  {
    code: 'g1', name: '중1', cefr_reference: 'A1~A2', recommended_min_words: 5, recommended_max_words: 12,
    vocabulary_rules: [
      'CEFR A1~A2 수준의 기초 생활 어휘를 중심으로 사용한다.',
      '학교생활, 가족, 친구, 음식, 운동, 취미 등 친숙한 어휘를 사용한다.',
      '추상적 개념, 전문용어, 저빈도 어휘는 지양한다.',
    ].join('\n'),
    sentence_structure_rules: [
      '주어와 동사의 관계가 명확한 단문을 중심으로 구성한다.',
      '기본적인 목적어, 보어, 전치사구를 활용한다.',
      '복수의 종속절이나 중첩된 수식 구조는 지양한다.',
    ].join('\n'),
    topic_rules: [
      '학생이 일상생활에서 쉽게 접할 수 있는 상황을 사용한다.',
      '별도의 배경지식 없이 문장의 의미를 이해할 수 있어야 한다.',
    ].join('\n'),
    restrictions: [
      '선택된 문법 개념 이외의 복잡한 문법 구조는 최소화한다.',
      '어휘 해석의 어려움이 문법 판단을 방해하지 않도록 한다.',
    ].join('\n'),
  },
  {
    code: 'g2', name: '중2', cefr_reference: 'A2', recommended_min_words: 8, recommended_max_words: 16,
    vocabulary_rules: [
      'CEFR A2 수준의 기본 교과 및 일상생활 어휘를 사용한다.',
      '경험, 감정, 계획, 여행, 건강, 인간관계 관련 어휘를 활용한다.',
      '지나치게 추상적이거나 학술적인 어휘는 지양한다.',
    ].join('\n'),
    sentence_structure_rules: [
      '단문과 기본적인 중문 및 복문을 활용한다.',
      '기본 접속사, 전치사구, 준동사, 간단한 수식어를 활용한다.',
      '하나의 종속절을 포함하는 문장을 사용할 수 있다.',
      '주절과 종속절의 관계가 명확하도록 구성한다.',
    ].join('\n'),
    topic_rules: [
      '일상생활, 학교 활동, 여행, 개인적 경험 등을 활용한다.',
      '구체적이고 쉽게 이해할 수 있는 상황을 제시한다.',
    ].join('\n'),
    restrictions: [
      '복잡한 절의 중첩과 지나치게 긴 명사구는 피한다.',
      '선택된 문법 개념이 문장의 핵심 평가 요소가 되도록 한다.',
    ].join('\n'),
  },
  {
    code: 'g3', name: '중3', cefr_reference: 'A2~B1', recommended_min_words: 10, recommended_max_words: 20,
    vocabulary_rules: [
      'CEFR A2~B1 수준의 중학교 심화 어휘를 사용한다.',
      '문화, 환경, 진로, 기술, 사회생활 등 다양한 소재의 어휘를 활용한다.',
      '기본적인 추상명사와 문맥을 통해 이해할 수 있는 어휘를 허용한다.',
    ].join('\n'),
    sentence_structure_rules: [
      '다양한 중문과 복문을 활용한다.',
      '관계절, 명사절, 부사절 및 준동사구를 활용할 수 있다.',
      '명사를 수식하는 구와 절을 포함할 수 있다.',
      '제한적인 절의 중첩을 허용하되 문장의 핵심 구조는 명확해야 한다.',
    ].join('\n'),
    topic_rules: [
      '개인적 경험뿐 아니라 문화, 환경, 사회적 상황을 활용한다.',
      '원인과 결과, 조건, 비교 등의 논리적 관계를 포함할 수 있다.',
    ].join('\n'),
    restrictions: [
      '고도의 학술 어휘나 복잡한 다층 수식 구조는 지양한다.',
      '문법 개념과 무관한 독해 부담을 최소화한다.',
    ].join('\n'),
  },
  {
    code: 'h1', name: '고1', cefr_reference: 'B1~B2', recommended_min_words: 12, recommended_max_words: 25,
    vocabulary_rules: [
      'CEFR B1~B2 수준의 고등학교 기본 어휘를 사용한다.',
      '사회, 교육, 과학, 심리, 환경 관련 일반 교양 어휘를 활용한다.',
      '추상명사, 파생어, 다양한 동사 및 형용사 표현을 적절히 활용한다.',
      '지나치게 전문적이거나 희귀한 어휘는 지양한다.',
    ].join('\n'),
    sentence_structure_rules: [
      '다양한 종속절과 준동사구를 활용한다.',
      '관계절, 분사구, 전치사구 등을 포함한 명사 수식 구조를 활용한다.',
      '두 개 이상의 문법 구조가 결합된 문장을 허용한다.',
      '주어와 동사 사이에 수식어가 포함될 수 있다.',
      '문장 내 논리적 관계와 핵심 구조가 명확해야 한다.',
    ].join('\n'),
    topic_rules: [
      '고등학교 교과서 및 모의고사에서 접할 수 있는 일반 교양 소재를 활용한다.',
      '원인과 결과, 주장과 근거, 비교와 대조 등의 관계를 포함할 수 있다.',
    ].join('\n'),
    restrictions: [
      '어휘 난이도만으로 문제의 난이도를 높이지 않는다.',
      '문법적 판단과 무관한 과도한 배경지식을 요구하지 않는다.',
    ].join('\n'),
  },
  {
    code: 'h2', name: '고2', cefr_reference: 'B2', recommended_min_words: 15, recommended_max_words: 30,
    vocabulary_rules: [
      'CEFR B2 수준의 고등학교 심화 어휘를 사용한다.',
      '사회과학, 자연과학, 경제, 기술, 인문학 관련 일반 학술 어휘를 활용한다.',
      '추상명사, 다의어, 파생어, 자연스러운 연어 및 학술적 표현을 활용한다.',
      '문맥 없이 이해하기 어려운 전문용어와 극단적인 저빈도 어휘는 지양한다.',
    ].join('\n'),
    sentence_structure_rules: [
      '복합적인 종속절과 다층적인 수식 구조를 활용한다.',
      '관계절, 분사구문, 명사절, 동격절 등을 자연스럽게 결합할 수 있다.',
      '주어와 동사 사이에 복수의 수식어가 위치할 수 있다.',
      '긴 명사구, 병렬구조, 삽입구 등을 활용할 수 있다.',
      '선택된 문법 개념을 평가하는 데 필요한 경우 복잡한 문장 구조를 허용한다.',
    ].join('\n'),
    topic_rules: [
      '경제, 심리, 기술 발전, 사회현상, 과학적 원리 등 심화된 소재를 활용한다.',
      '추상적인 개념과 복합적인 논리 관계를 포함할 수 있다.',
    ].join('\n'),
    restrictions: [
      '문장 구조가 복잡하더라도 문법적 판단의 근거는 명확해야 한다.',
      '불필요한 수식어를 추가하여 인위적으로 문장을 길게 만들지 않는다.',
    ].join('\n'),
  },
  {
    code: 'h3', name: '고3', cefr_reference: 'B2~C1', recommended_min_words: 18, recommended_max_words: 35,
    vocabulary_rules: [
      'CEFR B2~C1 수준의 수능 및 고등학교 심화 어휘를 사용한다.',
      '철학, 인지과학, 사회과학, 경제, 기술, 예술 등 다양한 학술적 소재의 어휘를 활용한다.',
      '추상적 표현, 명사화, 다의어, 학술적 연어 및 논리적 연결 표현을 자연스럽게 사용한다.',
      '단순히 어휘 수준을 높이기 위한 희귀 단어 및 전문용어의 남용은 금지한다.',
    ].join('\n'),
    sentence_structure_rules: [
      '복합적인 종속절과 중첩된 수식 구조를 활용한다.',
      '관계절, 명사절, 분사구문, 동격절, 삽입구 등을 자연스럽게 결합할 수 있다.',
      '긴 주어, 복합 명사구, 주어와 동사 사이의 수식 구조를 활용할 수 있다.',
      '문법적으로 필요한 경우 도치, 강조, 생략, 병렬 등의 구조를 활용한다.',
      '수능 및 고등학교 모의고사에서 볼 수 있는 자연스러운 학술적 문체를 지향한다.',
      '출제 개념의 특성상 짧은 문장이 적합한 경우에는 권장 단어 수보다 짧게 구성하는 예외를 허용한다.',
    ].join('\n'),
    topic_rules: [
      '추상적인 개념, 학술적 주장, 인과관계, 비교와 대조, 일반화 등을 활용한다.',
      '단순 일상생활 문장뿐 아니라 논리적 사고가 포함된 문장을 구성한다.',
    ].join('\n'),
    restrictions: [
      '문법 문제를 어휘 문제나 독해 문제로 변질시키지 않는다.',
      '전문적인 배경지식 없이도 문법적 정답을 판단할 수 있어야 한다.',
      '불필요하게 난해하거나 부자연스러운 문장을 생성하지 않는다.',
      '문장 길이와 구조의 복잡성보다 문법적 정확성과 자연스러움을 우선한다.',
    ].join('\n'),
  },
];
// 학습 수준은 어휘·문장 길이·구조·소재를 결정하고, 난이도는 문법적 판단 과정·정답 단서의
// 직접성·오답의 정교함·개념 응용 수준을 결정한다 — 두 축이 섞이지 않도록 설계(GPT 피드백 기반).
// "출제 개념 범위"는 난이도가 높아져도 사용자가 선택한 소분류 범위를 벗어나지 않는다는 점이 핵심.
const DIFFICULTY_PROFILES = [
  {
    code: 'low', name: '하',
    purpose: [
      '선택된 문법 개념의 기본 원리와 대표적인 용법을 이해하고 있는지 평가한다.',
      '학습자가 해당 문법 규칙을 직접 적용하여 정답을 판단할 수 있도록 출제한다.',
    ].join('\n'),
    judgment_criteria: [
      '하나의 핵심 문법 규칙을 적용하면 정답을 판단할 수 있도록 한다.',
      '복합적인 문법 분석이나 여러 단계의 추론을 요구하지 않는다.',
      '선택된 문법 개념의 대표적이고 일반적인 사용 형태를 중심으로 출제한다.',
    ].join('\n'),
    clue_criteria: [
      '정답 판단에 필요한 문법적 또는 의미적 단서를 명확하게 제시한다.',
      '주어와 동사의 관계, 능동과 수동의 관계, 시제 단서 등이 쉽게 파악되도록 구성한다.',
      '정답 판단에 불필요한 정보를 최소화한다.',
    ].join('\n'),
    distractor_criteria: [
      '해당 문법 개념의 기초적인 학습 오류를 활용한다.',
      '올바른 문법 규칙을 알고 있다면 오답을 비교적 쉽게 구별할 수 있도록 한다.',
      '지나치게 정교한 유사 문법 형태나 예외적인 표현은 지양한다.',
      '문법 개념과 무관한 엉뚱한 선택지는 사용하지 않는다.',
    ].join('\n'),
    structure_criteria: [
      '선택된 학습 수준의 어휘 및 문장 구조 기준을 준수한다.',
      '문법 판단에 필요한 핵심 문장 성분의 관계가 명확하게 드러나도록 한다.',
      '불필요한 삽입구, 중첩된 종속절 및 복잡한 수식 구조를 최소화한다.',
    ].join('\n'),
    concept_scope: [
      '선택된 문법 개념의 기본적인 형태와 대표 용법을 중심으로 출제한다.',
      '해당 개념과 직접 관련되지 않은 심화 문법이나 예외 규칙을 정답 판단의 필수 조건으로 사용하지 않는다.',
      '사용자가 선택한 문법 개념 자체가 심화 개념인 경우에는 해당 개념의 가장 기본적인 적용 형태를 출제한다.',
    ].join('\n'),
    type_application: [
      '객관식: 기본 문법 규칙을 통해 정답과 오답을 명확하게 구별할 수 있도록 한다.',
      '주관식: 수정하거나 변환해야 하는 문법 요소가 명확하도록 구성한다.',
      '서술형: 필요한 문법 구조와 작성 조건을 직접적으로 제시하고 기본적인 문장 구성을 요구한다.',
    ].join('\n'),
    restrictions: [
      '어휘의 어려움으로 난이도를 조절하지 않는다.',
      '함정형 문제, 불필요한 복합 판단 및 모호한 문맥을 지양한다.',
      '지나치게 단순하거나 정답이 문법 지식 없이도 드러나는 문제는 생성하지 않는다.',
    ].join('\n'),
  },
  {
    code: 'mid', name: '중',
    purpose: [
      '선택된 문법 개념의 기본 원리를 이해하고 다양한 문장과 문맥에 적용할 수 있는지 평가한다.',
      '단순한 문법 규칙 암기를 넘어 문장 구조와 의미 관계를 분석하도록 출제한다.',
    ].join('\n'),
    judgment_criteria: [
      '핵심 문법 규칙과 함께 문장 성분, 수식 관계 또는 의미 관계를 분석하도록 한다.',
      '필요한 경우 서로 관련된 두 가지 이상의 문법적 단서를 종합하여 판단하도록 한다.',
      '단순히 특정 단어나 문법 형태를 발견하는 것만으로 정답을 판단할 수 있는 문제를 지양한다.',
    ].join('\n'),
    clue_criteria: [
      '정답 판단에 필요한 단서를 직접적으로 제시하거나 문장 구조 및 문맥에 자연스럽게 포함한다.',
      '주어와 동사, 수식어와 피수식어, 선행사와 관계사 등의 관계를 분석해야 정답을 판단할 수 있도록 한다.',
      '필요한 경우 시간적 선후 관계, 논리적 관계, 능동과 수동의 관계를 함께 고려하도록 한다.',
      '정답 판단에 필요한 정보는 충분히 제공한다.',
    ].join('\n'),
    distractor_criteria: [
      '실제 학습자가 혼동하기 쉬운 문법 형태와 오류를 활용한다.',
      '형태가 유사하거나 문맥에 따라 사용 가능성이 달라지는 표현을 활용할 수 있다.',
      '오답이 표면적으로는 자연스러워 보이지만 해당 문장의 문법 구조 또는 의미 관계에는 적합하지 않도록 구성한다.',
      '선택지 간 길이, 어휘 수준 및 표현 방식의 차이가 정답의 단서가 되지 않도록 한다.',
    ].join('\n'),
    structure_criteria: [
      '선택된 학습 수준의 어휘 및 문장 구조 기준을 준수한다.',
      '해당 학년에서 허용되는 전치사구, 관계절, 준동사구, 종속절 및 수식 구조를 적절히 활용한다.',
      '핵심 문장 성분 사이에 수식어를 배치하여 일정 수준의 구조 분석을 요구할 수 있다.',
      '문법적 판단과 무관한 복잡한 문장 구조는 지양한다.',
    ].join('\n'),
    concept_scope: [
      '선택된 문법 개념의 다양한 적용 형태와 응용 용법을 활용한다.',
      '선택된 개념과 직접적으로 관련된 유사 문법 형태를 비교 대상으로 활용할 수 있다.',
      '관련 문법 개념을 활용하더라도 핵심 평가 대상은 사용자가 선택한 문법 개념이어야 한다.',
      '선택된 소분류의 범위를 벗어나는 독립적인 문법 개념을 주된 평가 대상으로 삼지 않는다.',
    ].join('\n'),
    type_application: [
      '객관식: 실제 혼동하기 쉬운 오답을 구성하고 문장 구조와 문맥을 분석해야 정답을 판단할 수 있도록 한다.',
      '주관식: 문법적 관계를 파악한 후 적절한 형태로 수정하거나 변환하도록 한다.',
      '서술형: 주어진 문법 조건을 문장 구조와 의미에 맞게 적용하도록 하며, 필요한 경우 두 가지 이상의 관련 조건을 제시한다.',
    ].join('\n'),
    restrictions: [
      '단순한 규칙 암기만으로 모든 문항의 정답을 판단할 수 있도록 구성하지 않는다.',
      '희귀 어휘나 불필요하게 긴 문장을 사용하여 난이도를 인위적으로 높이지 않는다.',
      '복수 정답이 발생하거나 문맥에 따라 정답이 달라지는 모호한 문제를 생성하지 않는다.',
    ].join('\n'),
  },
  {
    code: 'high', name: '상',
    purpose: [
      '선택된 문법 개념에 대한 깊이 있는 이해와 정밀한 문법적 판단 능력을 평가한다.',
      '문장 구조, 의미 관계, 문법적 기능 및 문맥을 종합적으로 분석하여 정답을 판단하도록 출제한다.',
      '단순한 형태 암기만으로는 해결하기 어려운 문제를 구성한다.',
    ].join('\n'),
    judgment_criteria: [
      '선택된 문법 개념을 중심으로 복수의 관련 문법적 또는 의미적 단서를 종합하여 판단하도록 한다.',
      '표면적인 문법 형태뿐 아니라 문장 내에서 수행하는 실제 문법적 기능을 분석하도록 한다.',
      '필요한 경우 핵심 문장 성분, 수식 범위, 논리적 관계, 시간적 관계, 능동과 수동의 관계 등을 정밀하게 분석하도록 한다.',
      '선택된 개념의 특성에 따라 일반적인 규칙과 제한 조건을 구별하도록 한다.',
      '단순한 규칙 적용만으로 즉시 해결되는 문항의 비중을 최소화한다.',
    ].join('\n'),
    clue_criteria: [
      '정답 판단에 필요한 단서를 문장 구조, 수식 관계 또는 문맥에 자연스럽게 포함한다.',
      '하나의 표면적 단서에만 의존하지 않고 관련 정보를 종합해야 정답을 판단할 수 있도록 한다.',
      '필요한 경우 가까이 위치한 문장 성분이 아닌 실제 문법적 관계를 분석하도록 구성한다.',
      '단서를 간접적으로 제시하더라도 정답 판단에 필요한 정보는 반드시 충분해야 한다.',
      '정보 부족이나 의미적 모호성을 난이도 상승 수단으로 사용하지 않는다.',
    ].join('\n'),
    distractor_criteria: [
      '해당 문법 개념과 혼동하기 쉬운 유사 문법 형태, 기능 및 용법을 활용한다.',
      '다른 문맥에서는 문법적으로 성립할 수 있지만 주어진 문장에서는 적절하지 않은 표현을 활용한다.',
      '표면적으로 자연스러워 보이더라도 문장 구조, 의미 관계 또는 문법적 제한 조건에 의해 배제되는 오답을 구성한다.',
      '오답은 실제 상위권 학습자도 문법적 근거를 분석해야 구별할 수 있도록 설계한다.',
      '모든 오답에 대해 명확하고 객관적인 오답 근거를 제시할 수 있어야 한다.',
      '단순한 철자 오류나 문법 개념과 무관한 명백한 오류를 난이도 상의 주요 오답으로 사용하지 않는다.',
    ].join('\n'),
    structure_criteria: [
      '선택된 학습 수준의 어휘 및 문장 구조 기준을 반드시 준수한다.',
      '해당 학년의 범위 내에서 복합 수식 구조, 종속절, 삽입구, 병렬구조 등을 필요한 경우 활용한다.',
      '주어와 동사, 선행사와 관계사, 수식어와 피수식어 등의 관계가 표면적으로 즉시 드러나지 않도록 구성할 수 있다.',
      '문장 구조의 복잡성은 선택된 문법 개념을 평가하는 데 실질적으로 기여해야 한다.',
      '복잡한 문장 구조가 필요하지 않은 문법 개념에서는 짧은 문장이라도 정교한 문법적 판단을 요구하도록 한다.',
    ].join('\n'),
    concept_scope: [
      '선택된 문법 개념의 심화 적용, 제한 조건, 유사 형태와의 구별을 중심으로 출제한다.',
      '해당 개념에 실제로 존재하는 예외적 용법이나 혼동하기 쉬운 구조를 활용할 수 있다.',
      '예외 규칙이 없는 개념에 인위적인 예외를 만들어내지 않는다.',
      '난이도를 높이기 위해 사용자가 선택하지 않은 문법 개념으로 출제 범위를 변경하지 않는다.',
      '선택되지 않은 관련 문법은 비교 또는 오답 구성에 활용할 수 있으나 핵심 평가 대상이 되어서는 안 된다.',
    ].join('\n'),
    type_application: [
      '객관식: 문법적으로 유사하고 설득력 있는 선택지를 구성하여 정밀한 구조 분석과 문맥 판단을 요구한다.',
      '주관식: 오류가 발생한 문법적 원인을 정확히 파악하고 문맥에 적합한 형태로 수정하거나 변환하도록 한다.',
      '서술형: 선택된 문법 개념을 중심으로 여러 관련 조건을 충족하면서 의미를 유지하고 정확한 문장을 구성하도록 한다. 문법적으로 타당하고 제시 조건을 충족하는 다양한 답안은 정답으로 인정할 수 있도록 한다.',
    ].join('\n'),
    restrictions: [
      '학년 기준을 초과하는 어휘나 문장 구조를 사용하여 난이도를 높이지 않는다.',
      '단순히 문장을 길게 만들거나 수식어를 추가하는 방식으로 난이도를 높이지 않는다.',
      '전문적인 배경지식, 과도한 독해 능력 또는 희귀 어휘 지식을 요구하지 않는다.',
      '문체상의 선호나 사용 빈도 차이를 절대적인 문법 오류로 취급하지 않는다.',
      '복수 정답, 논쟁의 여지가 있는 문법 판단 및 부자연스러운 표현을 허용하지 않는다.',
      '난이도보다 문법적 정확성, 정답의 타당성 및 문장의 자연스러움을 우선한다.',
    ].join('\n'),
  },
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
// 5) 개념별 상세 규칙(Layer 2) — "문법 개념별 상세 출제 프롬프트 구축" 작업으로
//    대분류 단위로 전체 소분류를 순차적으로 완성해 나간다(scripts/grammar-concept-rules/).
//    아직 작성되지 않은 리프는 아래 genericConceptRule()로 placeholder(version:1)를 생성하며,
//    이 placeholder는 해당 대분류 파일이 작성되는 즉시 version:2로 자동 승급된다
//    (아래 "버전 기준 upsert" 로직 참고 — 절대 범용 규칙을 최신 규칙 위에 덮어쓰지 않는다).
// ─────────────────────────────────────────────────────────────────────────
function genericConceptRule(leafName) {
  return {
    definition: `${leafName} 관련 문법 개념`,
    target_forms: [],
    learning_objectives: [],
    concept_scope: [],
    generation_conditions: [
      '문법적으로 정확한 문장을 구성할 것',
      '목표 문법 개념이 명확히 드러나는 문맥을 제공할 것',
      '정답 외 선택지가 성립하지 않는 명확한 근거가 있을 것',
    ],
    allowed_patterns: [], forbidden_patterns: [],
    judgment_rules: [], distractor_rules: [],
    common_errors: [], confusing_concepts: [],
    difficulty_guidelines: {}, restrictions: [],
    validation_conditions: ['객관식 정답은 반드시 하나일 것', '목표 문법 개념과 정답이 일치할 것'],
    examples: {}, explanation_rules: [],
    version: 1,
  };
}

// key: [대분류, 중분류, 소분류] 경로(exact match) → rule — 완성된 대분류 파일을 여기 합친다.
const ALL_CONCEPT_RULES = [
  ...SENTENCE_PATTERNS_RULES, ...TENSE_RULES, ...MODALS_RULES, ...PASSIVE_RULES, ...INFINITIVES_RULES,
  ...GERUNDS_RULES, ...PARTICIPLES_RULES, ...PARTICIPIAL_CLAUSES_RULES, ...RELATIVES_RULES,
  ...NOUNS_RULES, ...ARTICLES_RULES, ...ADJECTIVES_RULES, ...INDIRECT_QUESTIONS_RULES,
  ...CONJUNCTIONS_RULES, ...SUBJUNCTIVE_RULES, ...COMPARATIVES_RULES, ...AGREEMENT_RULES,
  ...PRONOUNS_RULES, ...ADVERBS_RULES, ...SPECIAL_STRUCTURES_RULES, ...PREPOSITIONS_RULES, ...SENTENCE_TYPES_RULES,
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
    common_rules: MAJOR_CATEGORY_RULES[major.name] ?? [],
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

  console.log('9) 개념 규칙(Layer 2) — 버전 기준 upsert(기존 버전 이상이면 보존)...');
  const { data: existingRules } = await db.from('grammar_concept_rules').select('category_id, version');
  const existingVersionByCategoryId = new Map((existingRules ?? []).map(r => [r.category_id, r.version ?? 1]));

  const detailedByLeafCode = {};
  for (const d of ALL_CONCEPT_RULES) {
    const leafCode = leafCodeByPath[d.path.join('>')];
    if (!leafCode) { console.warn(`  ⚠ 상세 규칙 대상 경로 "${d.path.join(' > ')}"를 찾지 못했습니다.`); continue; }
    detailedByLeafCode[leafCode] = d.rule;
  }

  const upsertRuleRows = [];
  let preservedCount = 0;
  for (const leafRow of leafRows) {
    const categoryId = idByCode[leafRow.code];
    const rule = detailedByLeafCode[leafRow.code] ?? genericConceptRule(leafRow.name);
    const existingVersion = existingVersionByCategoryId.get(categoryId);
    // 기존 행이 이 스크립트가 제시하는 버전과 같거나 더 높으면(운영 중 수기 개선 포함) 건드리지 않는다.
    if (existingVersion !== undefined && existingVersion >= (rule.version ?? 1)) { preservedCount++; continue; }
    upsertRuleRows.push({ category_id: categoryId, ...rule });
  }
  if (upsertRuleRows.length > 0) {
    await upsertChunked('grammar_concept_rules', upsertRuleRows, 'category_id');
  }
  console.log(`  → ${upsertRuleRows.length}건 insert/upgrade (기존 버전 보존 ${preservedCount}건)`);

  console.log('완료.');
  console.log(`대분류 ${majorRows.length} / 중분류 ${mediumRows.length} / 소분류 ${leafRows.length}`);
}

main().catch(e => { console.error(e); process.exit(1); });
