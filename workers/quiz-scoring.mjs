export const DEFAULT_QUIZ_RULES = Object.freeze({quizPass:5,quizFail:-5});

export function normalizeQuizRules(raw){
  const source=raw&&typeof raw==='object'?raw:{};
  const number=(value,fallback,min,max)=>{
    const parsed=Number(value);
    const rounded=Number.isFinite(parsed)?Math.round(parsed):fallback;
    return Math.max(min,Math.min(max,rounded));
  };
  return {
    quizPass:number(source.quizPass,DEFAULT_QUIZ_RULES.quizPass,0,100),
    quizFail:number(source.quizFail,DEFAULT_QUIZ_RULES.quizFail,-100,0)
  };
}

export function deriveQuizDelta(passCount,failCount,rawRules){
  if(!Number.isSafeInteger(passCount)||passCount<0||passCount>50||
     !Number.isSafeInteger(failCount)||failCount<0||failCount>50||
     passCount+failCount<1) {
    throw Object.assign(new Error('Pop Quiz counts must be integers from 0 to 50 and cannot both be zero'),{status:400});
  }
  const rules=normalizeQuizRules(rawRules);
  const delta=passCount*rules.quizPass+failCount*rules.quizFail;
  if(!Number.isSafeInteger(delta)||Math.abs(delta)>10000) {
    throw Object.assign(new Error('Pop Quiz point result is outside the allowed range'),{status:400});
  }
  return {delta,rules,correctDelta:passCount*rules.quizPass,wrongDelta:failCount*rules.quizFail};
}
