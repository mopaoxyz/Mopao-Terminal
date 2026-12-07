# 如何下限价单

限价单会在代币达到你的目标时买入或卖出。限价单目前支持 **BNB Chain**、**Solana**、**Base**、**Ethereum**、**Robinhood Chain** 和 **Elysium** 的现货市场，其他网络暂时只支持市价单；更多网络见[路线图](/docs/roadmap)。

## 步骤

1. 打开一个现货代币，选择 **Limit**。
2. 选择 **Buy** 或 **Sell**。
3. 将触发条件设为**目标价格**或**目标市值**。
4. 输入数量并选择支付币种。
5. 选择有效期：1 小时、24 小时、7 天或 30 天。
6. 核对按钮上方显示的最少收到数量和服务费。
7. 点击 **Place Buy Order** 或 **Place Sell Order**，一键下单。

订单会一直挂单，直到成交、被你取消或到期。Solana 订单通过 Jupiter 执行，BNB Chain、Base、Ethereum 和 Robinhood Chain 订单通过 1inch 执行，Elysium 订单通过 KyberSwap 执行。

> 在 Elysium 上，0.5% 服务费在下单时收取（在订单金额之外）。取消订单或订单过期均不退还。

## 如何管理订单

投资组合中的 **Limit Orders** 标签会汇总所有代币和网络的订单。

- **当前订单**列出仍在等待的订单，可在此取消。
- **历史订单**列出已成交、已取消和已过期的订单。

取消订单是一笔链上交易，请稍等确认。如果看到“Order confirmation unavailable”，请先查看当前订单再重新下单，以免重复下两笔。
