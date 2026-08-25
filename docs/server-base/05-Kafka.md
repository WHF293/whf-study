# 05 - Kafka

> 🔗 **相关笔记**：
> - [06 - 消息队列 MQ](/server-base/06-消息队列MQ) — Kafka 是 MQ 的一种
> - [02 - 分布式](/server-base/02-分布式) — 分布式共识、副本机制
> - [01 - 微服务](/server-base/01-微服务) — 事件驱动架构的核心

## 本章概述

**Kafka** 是 LinkedIn 开发的**分布式事件流平台**。它**不只是消息队列**——更是事件流处理的核心组件。

本章讲：
1. Kafka 是什么
2. 核心概念（Broker / Topic / Partition / Consumer Group）
3. 架构原理（分区 + 副本 + ISR）
4. 为什么快
5. 消息语义（at-most / at-least / exactly-once）
6. 与 RabbitMQ 对比
7. 典型场景

## 一、Kafka 是什么

### 1.1 一句话

> **Kafka = 分布式、高吞吐、可持久化的事件流平台**。

### 1.2 三大特性

| 特性 | 含义 |
|------|------|
| **发布 / 订阅** | 像消息队列 |
| **存储** | 消息持久化（不像传统 MQ 读完就丢）|
| **流处理** | Kafka Streams / ksqlDB 处理事件流 |

> **类比**：Kafka 像**超大的环形磁带录音机**——所有事件按时间顺序写到「磁带」（磁盘），多台录音机**复制**同一份磁带（副本），可以从任意位置**回放**。

## 二、核心概念

### 2.1 概念图

```
[Producer]  --发布-->  [Topic]  --订阅-->  [Consumer]
   用户服务               orders                订单服务
                                        库存服务
                                        邮件服务
                                        
Topic 内部：
  orders-0: [msg1, msg2, msg3, msg4, msg5, ...]
  orders-1: [msgA, msgB, msgC, ...]
  orders-2: [msgX, msgY, msgZ, ...]
```

### 2.2 核心术语

| 术语 | 解释 |
|------|------|
| **Producer** | 生产者，发消息 |
| **Consumer** | 消费者，读消息 |
| **Broker** | Kafka 服务器节点 |
| **Topic** | 主题，消息分类（类似数据库的表）|
| **Partition** | 分区，Topic 的分片 |
| **Offset** | 偏移量，消息在分区中的位置 |
| **Consumer Group** | 消费组，一组消费者协作消费 |
| **Replication** | 副本，分区有多个副本 |
| **ISR** | In-Sync Replicas，同步副本集 |
| **ZooKeeper / KRaft** | 集群协调（新版用 KRaft 替代 ZK）|

### 2.3 分区（Partition）：Kafka 的核心

```
Topic: orders (3 partitions, 2 replicas)

[orders-0 leader]   [orders-1 leader]   [orders-2 leader]
   ↓ 副本              ↓ 副本              ↓ 副本
[orders-0 follower][orders-1 follower][orders-2 follower]
```

- **每个分区是「有序、追加写」的日志**
- **分区之间无序**（全局无序，但分区内有序）
- 消息带**自增 offset**

### 2.4 类比

> Topic 像**报纸分类**（体育、财经、时事）——每个分类有多个版面（分区），每个版面按时间排版（offset）。读者（Consumer）可以**从头订**（earliest）也可以**从最新订**（latest）。

## 三、架构原理

### 3.1 整体架构

```
                    [Producer 1]   [Producer 2]   [Producer 3]
                         │              │              │
                         ↓              ↓              ↓
                    ┌─────────────────────────────────────┐
                    │       Kafka Cluster (3 Brokers)     │
                    │                                       │
                    │  [Topic: orders]                     │
                    │  ├─ Partition 0 (Leader: B1, Rep: B2)│
                    │  ├─ Partition 1 (Leader: B2, Rep: B3)│
                    │  └─ Partition 2 (Leader: B3, Rep: B1)│
                    └─────────────────────────────────────┘
                         │              │              │
                         ↓              ↓              ↓
                    [Consumer 1]  [Consumer 2]  [Consumer 3]
                    (Consumer Group: order-service)
```

### 3.2 分区策略

```python
# 默认分区器：key 哈希
producer.send('orders', key='user-123', value={...})
# key 相同的消息会到同一分区（保证顺序）

# 自定义分区器
producer.send('orders', partition=2, value={...})
```

### 3.3 副本机制（Replication）

- 每个分区有 **1 个 Leader** + **N 个 Follower**
- **所有读写走 Leader**（主从架构）
- Follower 同步 Leader 数据（**异步**）
- Leader 挂了 → 选新 Leader（从 Follower）

### 3.4 ISR（In-Sync Replicas）

- **同步副本集**：追上 Leader 的副本
- **acks=all** 时，必须所有 ISR 都确认才返回成功
- Follower 掉队太久会被踢出 ISR
- Leader 挂了，**只从 ISR 里选新 Leader**

### 3.5 Controller（集群管理）

早期依赖 **ZooKeeper** 选 Controller；新版用 **KRaft**（Kafka 自带的 Raft 实现）：

```
ZooKeeper 模式（旧）：    KRaft 模式（新，Kafka 3.3+）：
  [Controller]              [Controller（由 Raft 选）]
      ↕ ZK                    ↕ Kafka 内部
  [ZK 集群]                  [Broker 1, 2, 3]
```

> 新版本**强烈推荐 KRaft**——少一个组件，性能更好。

## 四、为什么 Kafka 这么快

### 4.1 性能数字

- 单 Broker：每秒百万级消息
- 集群：每秒千万级
- 延迟：毫秒级（典型 5-10ms）

### 4.2 关键优化

| 优化 | 解释 |
|------|------|
| **顺序写磁盘** | 追加到日志末尾，磁头不移动，**比随机写快 1000 倍** |
| **零拷贝（Zero Copy）** | `sendfile()` 系统调用，磁盘 → 网卡**不走用户态** |
| **页缓存（Page Cache）** | 用 OS 页缓存，不直接写磁盘 |
| **批量发送** | 多条消息一起发，减少网络开销 |
| **批量压缩** | 多条消息一起压缩（gzip/snappy/lz4）|
| **分区并行** | 一个 Topic 多分区，**多消费者并行** |

### 4.3 类比

> Kafka 像**巨型仓库的传送带**——货物（消息）按顺序堆在传送带（顺序写），传送带很长（磁盘），多个人同时从不同位置取货（并行消费）。

## 五、消息语义

### 5.1 三种消息投递语义

| 语义 | 含义 | 风险 |
|------|------|------|
| **at-most-once**（最多一次）| 可能丢，不重复 | 网络丢 |
| **at-least-once**（至少一次）| 不丢，可能重复 | 重试会重复 |
| **exactly-once**（恰好一次）| 不丢，不重复 | 实现复杂 |

### 5.2 配置实现

```python
# at-most-once：acks=0
producer = KafkaProducer(acks=0)  # 发完不等确认，最快但可能丢

# at-least-once：acks=all + 重试
producer = KafkaProducer(
    acks='all',                          # 所有副本确认
    retries=3,                           # 失败重试 3 次
    enable_idempotence=False            # 关闭幂等（可能重复）
)
# Consumer 端：处理后再提交 offset
consumer.commit()  # 手动提交

# exactly-once：幂等 + 事务
producer = KafkaProducer(
    acks='all',
    enable_idempotence=True,             # 幂等
    transactional_id='order-producer-1'  # 事务 ID
)
producer.begin_transaction()
producer.send(...)
producer.commit_transaction()
```

### 5.3 消费端去重（at-least-once 通用做法）

```python
# 用唯一 ID 去重
processed_ids = set()  # 或 Redis

def on_message(msg):
    if msg.key in processed_ids:
        return  # 已处理，跳过
    process(msg.value)
    processed_ids.add(msg.key)
    # 或写到 Redis
    redis.setex(f'processed:{msg.key}', 86400, '1')
```

## 六、Consumer Group 消费模型

### 6.1 概念

```
[Topic: orders, 3 partitions]

Consumer Group: order-processor
  ├─ Consumer 1 → 消费 partition 0
  ├─ Consumer 2 → 消费 partition 1
  └─ Consumer 3 → 消费 partition 2

每个 partition 只能被组内一个 consumer 消费（**单播**）
不同 group 之间互不影响（**广播**）
```

### 6.2 关键规则

- 消费者数 ≤ 分区数（多了没用）
- 消费者数 > 分区数（部分消费者闲着）
- **同一分区内消息有序**
- **跨分区无序**（按 key 路由保证有序）

### 6.3 Offset 提交

```python
# 自动提交（默认）
consumer = KafkaConsumer('orders', enable_auto_commit=True)
# 风险：处理一半挂了，下次重复处理

# 手动提交（推荐）
consumer = KafkaConsumer('orders', enable_auto_commit=False)
for msg in consumer:
    process(msg)
    consumer.commit()  # 处理完才提交
```

## 七、典型场景

### 7.1 异步解耦

```
[用户服务] --下单--> [Kafka] --订阅--> [库存服务]
                        │     --订阅--> [支付服务]
                        │     --订阅--> [推荐服务]
                        │     --订阅--> [搜索服务]
```

服务之间不直接调用，通过 Kafka 解耦。

### 7.2 事件溯源（Event Sourcing）

```
[所有状态变更作为事件写入 Kafka]
  OrderCreated → OrderPaid → OrderShipped → OrderCompleted

  → 任何时候可以重放事件恢复状态
```

### 7.3 CDC（Change Data Capture）

```
[MySQL] --binlog--> [Debezium] --> [Kafka] --订阅--> [Elasticsearch]
                                          --订阅--> [数据仓库]
```

数据库变更实时同步到其他系统。

### 7.4 日志聚合

```
[App Server 1]  ─┐
[App Server 2]  ─┼──→ [Kafka] ──→ [ELK]
[App Server N]  ─┘
```

### 7.5 流量削峰

```
[双十一秒杀请求] → [Kafka] → [消费者按能力处理]
   100 万 QPS           ↓
                     10 万 QPS 消费
```

## 八、Kafka vs RabbitMQ

| 维度 | Kafka | RabbitMQ |
|------|-------|----------|
| 定位 | 事件流平台 | 消息队列 |
| 性能 | 极高（百万/秒）| 中（万/秒）|
| 消息保留 | 按时间/大小，**不丢** | 消费后删除 |
| 顺序保证 | 分区内有序 | 单队列有序 |
| 路由 | 按 key 哈希 | 复杂路由规则 |
| 协议 | 自有协议 | AMQP |
| 适合 | 日志、事件流、CDC | 业务消息、复杂路由 |
| 持久化 | 强 | 弱 |

> **Kafka**：**高吞吐 + 长期保留 + 回放**。
> **RabbitMQ**：**复杂路由 + 灵活消费**。

## 九、核心配置

### 9.1 Producer

```python
producer = KafkaProducer(
    bootstrap_servers='kafka1:9092,kafka2:9092,kafka3:9092',
    key_serializer=lambda k: k.encode('utf-8'),
    value_serializer=lambda v: json.dumps(v).encode('utf-8'),
    acks='all',                  # 所有副本确认
    retries=3,
    enable_idempotence=True,
    max_in_flight_requests_per_connection=5,  # 幂等允许最多 5
    compression_type='snappy',
    linger_ms=10,                # 批量发送延迟
    batch_size=16384,
)
```

### 9.2 Consumer

```python
consumer = KafkaConsumer(
    'orders',
    bootstrap_servers='kafka1:9092,kafka2:9092,kafka3:9092',
    group_id='order-processor',
    auto_offset_reset='earliest',     # 没有 offset 时从最早开始
    enable_auto_commit=False,
    max_poll_records=500,             # 每次最多拉 500 条
    session_timeout_ms=30000,         # 30s 没心跳视为挂
)
```

### 9.3 Broker（server.properties）

```properties
# 集群
broker.id=1
listeners=PLAINTEXT://0.0.0.0:9092
advertised.listeners=PLAINTEXT://kafka1:9092

# 存储
log.dirs=/var/lib/kafka/data
log.retention.hours=168      # 保留 7 天
log.segment.bytes=1073741824  # 每个段 1GB

# 副本
default.replication.factor=3
min.insync.replicas=2
```

## 十、Spring Boot / Node.js 实战

### Node.js（kafkajs）

```javascript
const { Kafka } = require('kafkajs');
const kafka = new Kafka({ clientId: 'myapp', brokers: ['localhost:9092'] });

// Producer
const producer = kafka.producer();
await producer.connect();
await producer.send({
  topic: 'orders',
  messages: [{ key: 'order-123', value: JSON.stringify({ amount: 99.9 }) }],
});

// Consumer
const consumer = kafka.consumer({ groupId: 'order-processor' });
await consumer.connect();
await consumer.subscribe({ topic: 'orders', fromBeginning: true });
await consumer.run({
  eachMessage: async ({ topic, partition, message }) => {
    console.log({ key: message.key, value: message.value.toString() });
  },
});
```

## 速查表

| 概念 | 解释 |
|------|------|
| Broker | Kafka 服务器 |
| Topic | 消息分类 |
| Partition | 分区（并行单位）|
| Offset | 消息位置 |
| Consumer Group | 消费者组 |
| ISR | 同步副本集 |
| Leader/Follower | 主/从 |
| acks | 副本确认级别（0/1/all）|
| exactly-once | 幂等 + 事务 |

## 常见陷阱

- **❌ 用默认配置上生产**：`acks=1`、`auto_offset_reset=latest`、无副本——都可能丢消息。
- **❌ 分区数设太少**：后期想加很难。**预留充足**（如 100 个分区）。
- **❌ Consumer 没提交 offset**：重启后**重头开始**消费。
- **❌ 用太多 partition**：每个 partition 都有文件句柄，1 台机器超过几千会出问题。
- **❌ 消息太大**：Kafka 设计是**小消息**（几 KB）。**大消息会拖慢整个集群**。
- **❌ 没监控 lag**：消费者落后多少不知道。**用 Burrow / 阿里云日志**监控。
- **❌ at-least-once 假设 exactly-once**：业务上不幂等会**数据不一致**。
- **❌ 顺序假设**：Kafka **只保证分区内有序**。跨分区无序——要全局有序只能 1 个分区。

## 小结

- **Kafka = 分布式事件流平台**，**高吞吐、可持久、可回放**
- **核心概念**：Topic、Partition、Offset、Consumer Group、ISR
- **架构**：分区 + 副本 + ISR + KRaft（新版去 ZK）
- **为什么快**：顺序写 + 零拷贝 + 页缓存 + 批量 + 压缩
- **消息语义**：at-most / at-least / exactly-once
- **适用**：日志、事件流、CDC、流量削峰、事件溯源
- **vs RabbitMQ**：Kafka 强吞吐 + 长期保留；RabbitMQ 强路由 + 灵活

下一章讲更广义的「**消息队列**」概念和对比，详见 [06 - 消息队列 MQ](/server-base/06-消息队列MQ)。
