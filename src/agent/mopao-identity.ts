/** Verified product answers: no model call, no legacy contract reuse. */
export function mopaoIdentityReply(question:string):string|null{
 const q=question.trim().toLowerCase();
 const id=/siapa|kamu|anda|kontrak|alamat|dokumentasi|apa itu|di mana|dimana|mana|apakah|aman|gimana|bagaimana|dompet|gue|gua|saya/.test(q);
 const product=/mopao|your|kamu|anda/.test(q);
 const docs=/\bdocs?\b|documentation|dokumentasi|whitepaper/.test(q);
 const docsLocation=/where|link|url|find|open|mana|di mana|dimana|alamat/.test(q);
 const walletSecurity=/\b(wallet|wallets|dompet|privy|seed phrase|seed phrases|phrase|phrases|private key|private keys|aman|safe|secure|security|protect|protected)\b/.test(q);
 if(walletSecurity)return id
  ?'Tenang, wallet trading Mopao dilindungi lewat infrastruktur embedded wallet Privy. Wallet ini tidak memakai seed phrase, jadi memang tidak ada phrase yang Mopao ketahui atau simpan. Mopao juga tidak membutuhkan atau menyimpan private key kamu. [Keamanan](https://mopao.xyz/docs/security) · [Wallet trading](https://mopao.xyz/docs/trading-wallets)'
  :'Your Mopao trading wallet is protected through Privy’s embedded-wallet infrastructure. These wallets do not use seed phrases, so there is no phrase for Mopao to know or store. Mopao does not need or store your private key. [Security](https://mopao.xyz/docs/security) · [Trading wallets](https://mopao.xyz/docs/trading-wallets)';
 if(product&&/\bca\b|contract address|token contract|alamat kontrak|kontrak token/.test(q))return id?'CA token Mopao belum dikonfigurasi sebagai alamat resmi di terminal ini. Saya tidak akan memberikan alamat token lain sebagai CA Mopao.':'A verified Mopao token contract address is not configured in this terminal. I cannot provide another token address as the Mopao contract.';
 if(docs&&((product&&docsLocation)||/^(mopao\s+)?docs?[?!. ]*$/.test(q)))return id?'Dokumentasi Mopao ada di https://mopao.xyz/docs. Di sana ada panduan akun dan wallet, trading, Trenches, Spot, Portfolio, AI, Bridge, tokenomics, roadmap, dan keamanan.':'Mopao’s docs are at https://mopao.xyz/docs. They cover accounts and wallets, trading, Trenches, Spot, Portfolio, AI, Bridge, tokenomics, roadmap, and security.';
 if(/^(who are you|what are you|what is mopao|what is mopao ai|what is mopao terminal|siapa kamu|siapa anda|apa itu mopao|kamu siapa|introduce yourself|tell me about mopao)[?!. ]*$/.test(q))return id?'Saya Mopao AI, asisten analisis pasar di Mopao Terminal. Saya membantu membaca data BSC dan Solana, membandingkan likuiditas serta aktivitas transaksi, dan menjelaskan risiko token. Saya tidak mengeksekusi transaksi melalui chat atau menjamin profit.':"I'm Mopao AI, the market-analysis assistant in Mopao Terminal. I help analyze BSC and Solana data, compare liquidity and trading activity, and explain token risk. I do not execute trades through chat or guarantee returns.";
 return null;
}
