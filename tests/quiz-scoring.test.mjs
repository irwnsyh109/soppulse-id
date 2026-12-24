import assert from 'node:assert/strict';
import {deriveQuizDelta,normalizeQuizRules,normalizeOnlineQuiz} from '../workers/quiz-scoring.mjs';

assert.deepEqual(normalizeQuizRules({quizPass:8.4,quizFail:-3.6}),{quizPass:8,quizFail:0});
assert.deepEqual(normalizeQuizRules({quizPass:200,quizFail:10}),{quizPass:100,quizFail:0});
assert.deepEqual(normalizeQuizRules(null),{quizPass:5,quizFail:0});
assert.deepEqual(deriveQuizDelta(2,1,{quizPass:7,quizFail:-4}),{
  delta:14,rules:{quizPass:7,quizFail:0},correctDelta:14,wrongDelta:0
});
assert.equal(deriveQuizDelta(1,1,{quizPass:5,quizFail:-5}).delta,5,'incorrect answers must not deduct points, including legacy negative rules');
assert.throws(()=>deriveQuizDelta(0,0,{}),{status:400});
assert.throws(()=>deriveQuizDelta(51,0,{}),{status:400});
assert.throws(()=>deriveQuizDelta(1.5,0,{}),{status:400});
console.log('Quiz scoring tests passed: server rule normalization, positive/negative components, net zero and input bounds.');

const onlineQuiz=normalizeOnlineQuiz({id:'daily-quiz-20261214-0001',title:'SOP Hari Ini',question:'Apa yang dilakukan sebelum membuka kasir?',options:['Periksa area dan perangkat','Langsung transaksi'],correctOptionIndex:0,points:999});
assert.equal(onlineQuiz.points,5,'online quiz reward is fixed at +5');
assert.equal(onlineQuiz.correctOptionIndex,0);
assert.throws(()=>normalizeOnlineQuiz({...onlineQuiz,options:['Sama','Sama']}),{status:400});
assert.throws(()=>normalizeOnlineQuiz({...onlineQuiz,correctOptionIndex:3}),{status:400});
assert.throws(()=>normalizeOnlineQuiz({...onlineQuiz,options:['Satu']}),{status:400});
console.log('Online quiz validation tests passed: multiple choice, unique options, fixed +5 and answer bounds.');
