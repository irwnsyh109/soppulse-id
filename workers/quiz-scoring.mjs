export const DEFAULT_QUIZ_RULES = Object.freeze({quizPass:5,quizFail:0});

export function normalizeQuizRules(raw){
  const source=raw&&typeof raw==='object'?raw:{};
  const number=(value,fallback,min,max)=>{
    const parsed=Number(value);
    const rounded=Number.isFinite(parsed)?Math.round(parsed):fallback;
    return Math.max(min,Math.min(max,rounded));
  };
  return {
    quizPass:number(source.quizPass,DEFAULT_QUIZ_RULES.quizPass,0,100),
    quizFail:0 // Incorrect answers never deduct points; ignore legacy Firebase/Worker values.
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

export function normalizeOnlineQuiz(raw){
  if(!raw||typeof raw!=='object'||Array.isArray(raw))throw Object.assign(new Error('Quiz payload is required'),{status:400});
  const id=String(raw.id||''),title=String(raw.title||'').trim(),question=String(raw.question||'').trim();
  const options=raw.options;
  const correctOptionIndex=Number(raw.correctOptionIndex);
  if(!/^[A-Za-z0-9_-]{16,64}$/.test(id))throw Object.assign(new Error('Invalid quiz ID'),{status:400});
  if(!title||title.length>100||!question||question.length>500)throw Object.assign(new Error('Quiz title or question is invalid'),{status:400});
  if(!Array.isArray(options)||options.length<2||options.length>4||options.some(value=>typeof value!=='string'||!value.trim()||value.trim().length>160))throw Object.assign(new Error('Quiz requires 2 to 4 valid answer options'),{status:400});
  if(new Set(options.map(value=>value.trim().toLocaleLowerCase('id-ID'))).size!==options.length)throw Object.assign(new Error('Quiz answer options must be unique'),{status:400});
  if(!Number.isInteger(correctOptionIndex)||correctOptionIndex<0||correctOptionIndex>=options.length)throw Object.assign(new Error('Correct answer must match one of the options'),{status:400});
  return {id,title,question,options:options.map(value=>value.trim()),correctOptionIndex,points:5};
}
