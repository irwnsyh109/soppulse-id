import assert from 'node:assert/strict';
import {deriveQuizDelta,normalizeQuizRules} from '../workers/quiz-scoring.mjs';

assert.deepEqual(normalizeQuizRules({quizPass:8.4,quizFail:-3.6}),{quizPass:8,quizFail:-4});
assert.deepEqual(normalizeQuizRules({quizPass:200,quizFail:10}),{quizPass:100,quizFail:0});
assert.deepEqual(normalizeQuizRules(null),{quizPass:5,quizFail:-5});
assert.deepEqual(deriveQuizDelta(2,1,{quizPass:7,quizFail:-4}),{
  delta:10,rules:{quizPass:7,quizFail:-4},correctDelta:14,wrongDelta:-4
});
assert.equal(deriveQuizDelta(1,1,{quizPass:5,quizFail:-5}).delta,0);
assert.throws(()=>deriveQuizDelta(0,0,{}),{status:400});
assert.throws(()=>deriveQuizDelta(51,0,{}),{status:400});
assert.throws(()=>deriveQuizDelta(1.5,0,{}),{status:400});
console.log('Quiz scoring tests passed: server rule normalization, positive/negative components, net zero and input bounds.');
