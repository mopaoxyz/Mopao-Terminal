/** Verified product answers: no model call, no legacy contract reuse. */
export function mopaoIdentityReply(question:string):string|null{
 const q=question.trim().toLowerCase();
 const id=/siapa|kamu|anda|kontrak|alamat|dokumentasi|apa itu|di mana|dimana|mana|apakah|aman|gimana|bagaimana|dompet|gue|gua|saya/.test(q);
 const product=/mopao|your|kamu|anda/.test(q);
 const docs=/\bdocs?\b|documentation|dokumentasi|whitepaper/.test(q);
 const docsLocation=/where|link|url|find|open|mana|di mana|dimana|alamat/.test(q);
 const walletSecurity=/\b(wallet|wallets|dompet|privy|seed phrase|seed phrases|phrase|phrases|private key|private keys)\b/.test(q)||(/\bmopao\b/.test(q)&&!/\bca\b|contract|kontrak|\$mopao|\b(token|coin)\b/.test(q)&&/\b(aman|safe|secure|security|protect|protected)\b/.test(q));
 if(walletSecurity)return id
  ?'Tenang, wallet trading Mopao dilindungi lewat infrastruktur embedded wallet Privy. Wallet ini tidak memakai seed phrase, jadi memang tidak ada phrase yang Mopao ketahui atau simpan. Mopao juga tidak membutuhkan atau menyimpan private key kamu. [Keamanan](https://mopao.xyz/docs/security) · [Wallet trading](https://mopao.xyz/docs/trading-wallets)'
  :'Your Mopao trading wallet is protected through Privy’s embedded-wallet infrastructure. These wallets do not use seed phrases, so there is no phrase for Mopao to know or store. Mopao does not need or store your private key. [Security](https://mopao.xyz/docs/security) · [Trading wallets](https://mopao.xyz/docs/trading-wallets)';
 if(product&&!/aman|safe|rug|scam|legit/.test(q)&&/\bca\b|contract address|token contract|alamat kontrak|kontrak token/.test(q))return id?'CA resmi $MOPAO di Robinhood Chain: `0x66dc8c9951e98741eb3a3c1703184aa9c5cb4096`. Token lain yang memakai nama MOPAO bukan milik kami. [Tokenomics](https://mopao.xyz/docs/tokenomics)':'The only official $MOPAO contract is `0x66dc8c9951e98741eb3a3c1703184aa9c5cb4096` on Robinhood Chain. Any other token using the MOPAO name is not ours. [Tokenomics](https://mopao.xyz/docs/tokenomics)';
 if(docs&&((product&&docsLocation)||/^(mopao\s+)?docs?[?!. ]*$/.test(q)))return id?'Dokumentasi Mopao ada di https://mopao.xyz/docs. Di sana ada panduan akun dan wallet, trading, Trenches, Spot, Portfolio, AI, Bridge, tokenomics, roadmap, dan keamanan.':'Mopao’s docs are at https://mopao.xyz/docs. They cover accounts and wallets, trading, Trenches, Spot, Portfolio, AI, Bridge, tokenomics, roadmap, and security.';
 if(/^(who are you|what are you|what is mopao|what is mopao ai|what is mopao terminal|siapa kamu|siapa anda|apa itu mopao|kamu siapa|introduce yourself|tell me about mopao)[?!. ]*$/.test(q))return id?'Saya Mopao AI, asisten analisis pasar di Mopao Terminal. Saya membantu membaca data pasar multichain, membandingkan likuiditas serta aktivitas transaksi, dan menjelaskan risiko token. Saya tidak mengeksekusi transaksi melalui chat atau menjamin profit.':"I'm Mopao AI, the market-analysis assistant in Mopao Terminal. I help analyze multichain data, compare liquidity and trading activity, and explain token risk. I do not execute trades through chat or guarantee returns.";
 return null;
}
