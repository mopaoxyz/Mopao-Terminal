import {test} from "node:test";
import assert from "node:assert/strict";
import {mopaoIdentityReply} from "../src/agent/mopao-identity";
test("identity identifies Mopao, links the published docs, and never returns a legacy contract",()=>{assert.match(mopaoIdentityReply('Who are you?')!,/Mopao AI/);assert.match(mopaoIdentityReply('What is your CA?')!,/not configured/);assert.doesNotMatch(mopaoIdentityReply('What is the old Mopao contract address?')!,/0x[a-f0-9]{40}/i);assert.match(mopaoIdentityReply('Where are the Mopao docs?')!,/https:\/\/mopao\.xyz\/docs/);assert.match(mopaoIdentityReply('docs Mopao di mana?')!,/https:\/\/mopao\.xyz\/docs/);assert.equal(mopaoIdentityReply('Analyze this Solana token liquidity'),null);assert.match(mopaoIdentityReply('siapa kamu?')!,/Saya Mopao AI/);});
