# Which Miner to buy from: cost per verified correct answer, per Intent and Miner

Every answer we paid for on a case with an outside label: 741 answers, $7.41 test USDC, Telegraph testnet, 20 Nov - 4 Dec 2026.
Each answer is graded against the label (LLMBar human preference, SmartBugs/OpenZeppelin dataset labels, our planted-bug set), never against another Miner.
Miner ids: the id that answered; Miners that were paid under a second id before 2 Dec are counted once (6204 and 6119 = 302, 4425 = 7442, 4877 = 71074, 6121 = 9002, 4880 = 76441, 5311 = 20260828).
"No verdict" = the answer had no usable verdict field (paid, not counted as right). Cost per right answer = spend / right answers.
Overall: 468 right, 131 wrong, 142 no verdict; $0.016 per right answer.


## deliver (LLMBar, human labels)

| Intent | Miner | Paid answers | Spend | Right | Wrong (passed a bad one / failed a good one) | No verdict | Right, of answers with a verdict | $ per right answer |
|---|---|---|---|---|---|---|---|---|
| LLM_OUTPUT_EVALUATION_GENERAL | 76441 | 24 | $0.24 | 11 | 4 (3 / 1) | 9 | 73% | $0.022 |
| LLM_OUTPUT_EVALUATION_GENERAL | 20260828 | 11 | $0.11 | 5 | 3 (2 / 1) | 3 | 62% | $0.022 |
| LLM_OUTPUT_EVALUATION_GENERAL | 9002 | 9 | $0.09 | 2 | 4 (0 / 4) | 3 | 33% | $0.045 |
| LLM_OUTPUT_EVALUATION_GENERAL | 7310099 | 4 | $0.04 | 4 | 0 (0 / 0) | 0 | 100% | $0.010 |
| LLM_OUTPUT_EVALUATION_GENERAL | 302 | 2 | $0.02 | 2 | 0 (0 / 0) | 0 | 100% | $0.010 |
| TASK_EXECUTION_QUALITY_GENERAL | 302 | 264 | $2.64 | 178 | 66 (35 / 31) | 20 | 73% | $0.015 |
| TASK_EXECUTION_QUALITY_GENERAL | 20260828 | 88 | $0.88 | 27 | 15 (15 / 0) | 46 | 64% | $0.033 |
| TASK_EXECUTION_QUALITY_GENERAL | 7442 | 57 | $0.57 | 27 | 6 (4 / 2) | 24 | 82% | $0.021 |
| TASK_EXECUTION_QUALITY_GENERAL | 71074 | 18 | $0.18 | 6 | 5 (2 / 3) | 7 | 55% | $0.030 |
| TASK_EXECUTION_QUALITY_GENERAL | 9002 | 14 | $0.14 | 5 | 9 (0 / 9) | 0 | 36% | $0.028 |
| TASK_EXECUTION_QUALITY_GENERAL | 6255 | 7 | $0.07 | 1 | 2 (0 / 2) | 4 | 33% | $0.070 |

## ship (SmartBugs / OpenZeppelin labels)

| Intent | Miner | Paid answers | Spend | Right | Wrong (passed a bad one / failed a good one) | No verdict | Right, of answers with a verdict | $ per right answer |
|---|---|---|---|---|---|---|---|---|
| CODE_REVIEW_GENERAL | 7310045 | 92 | $0.92 | 73 | 1 (1 / 0) | 18 | 99% | $0.013 |
| CODE_REVIEW_GENERAL | 9002 | 19 | $0.19 | 16 | 3 (0 / 3) | 0 | 84% | $0.012 |
| CODE_REVIEW_GENERAL | 20260828 | 3 | $0.03 | 1 | 1 (0 / 1) | 1 | 50% | $0.030 |
| SECURITY_REVIEW_GENERAL | 9002 | 118 | $1.18 | 108 | 10 (0 / 10) | 0 | 92% | $0.011 |

## ship (planted bugs)

| Intent | Miner | Paid answers | Spend | Right | Wrong (passed a bad one / failed a good one) | No verdict | Right, of answers with a verdict | $ per right answer |
|---|---|---|---|---|---|---|---|---|
| CODE_REVIEW_GENERAL | 7310045 | 9 | $0.09 | 1 | 2 (0 / 2) | 6 | 33% | $0.090 |
| SECURITY_REVIEW_GENERAL | 719190 | 2 | $0.02 | 1 | 0 (0 / 0) | 1 | 100% | $0.020 |
