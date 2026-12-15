# 卡图审查记录 · v55

本批次采用 2026-12-08 的 [KARDS Toolbox 图像版本](https://github.com/Infinovast/kards-toolbox/blob/44fc292547f99a1021019501af0b16a36c28aeef/src/lib/cardImageVersions.ts)。对照 [Toolbox](https://github.com/Infinovast/kards-toolbox/blob/44fc292547f99a1021019501af0b16a36c28aeef/public/data/cards.json) 和 [CraftSoul](https://github.com/CraftSoul/kards-image-tool/blob/c5c427f4c18bc59a0aa2be5b7dddc732512c50bd/data.json) 的卡牌 ID 和预备状态。两个社区目录有可能共用上游。

| 参考范围 | 条目 |
| --- | ---: |
| 非预备、非衍生、无 _vet 后缀 | 900 |
| 非预备的 _vet 变体 | 44 |
| 预备 | 712 |
| OnlySpawnable | 89 |
| [COMETSERVER 快照](https://github.com/ghhhhughg638/COMETSERVER/blob/f040c4dab36b27395cedab9334c3303f41044798/config/card_catalog.json) | 944 |
| 仓库既有参考卡及总部 | 69 + 5 |

共 2,763 条参考记录，跨版本包含重复画面。目录没有逐张列出全部旧版异画或限时活动。没有命中只表示在这批参考中未检测到重复。新卡池发布后应更换快照，复核分类、条数和结果，重新检查已发布作品。

## 入库

1. 从[来源清单](../public/gallery/index.json)逐项追溯到作者和许可。核对图像本身的授权，排除 AI 生成、商业游戏截图、只有包装照片许可的封绘、带色卡及权利声明冲突的图。按单位可读性、年代及横向取景筛选。两幅模型试验为作者自行制作的 3D 插画。详见[授权记录](../RESOURCE-RIGHTS.md)。
2. originalSHA256 记录下载素材字节，可能是 Commons 提供的预览版本。发布图像等比缩至长边最多 1200 像素，缩略图最多 280 像素。工作台只在点击时下载展示大图。focus 为归一化主体位置。
3. 单位与指令分开截取画区，保留 SHA-256 和 64 位 DCT 感知哈希。候选图正向与镜像均对照参考库和本批其他作品。SIFT 特征按 128 张一批经 FLANN 最近邻比值筛选，去掉重复位置，再以 RANSAC 复核几何关系。指纹距离不超过 10 或至少 6 个几何内点均暂停入库。少于 5 个初始匹配的组不进入几何计算，报告中 0 表示未获得有效拟合。大幅重绘、极小局部、低纹理及未收录异画仍可能漏检。
4. [实际拦截](exclusions.json)中的 Fire Over Ploesti 与预备卡 b24_liberator 经目视确认同画。单独复查有 199 个不同位置吻合，感知哈希距离为 32。另有裁切、镜像、JPEG 压缩的已知重复样本作为阳性对照。模型试验阶段的两组可疑匹配经目视确认画面不同，同一位置多方向计票已去重。
5. 审核后再提交 [指纹索引](art-index.tsv)、[逐图结果](gallery-audit.json)和公开素材。构建校验文件、清单及索引摘要，禁止额外文件、已排除作品及待复核结果。授权和画面仍需人工审核。

## 复查

在仓库根目录执行。使用 Python、NumPy 和支持 AVIF 的 OpenCV（本次 5.1.0）。首次恢复需要联网，参考图与特征缓存留在本地，勿提交。快照工具对下载字节校验 SHA-256，来源变化时会报错。重新审查可使用已有缓存。

```sh
python tools/restore_art_refs.py .runtime/card-audit
python tools/audit_art.py .runtime/card-audit
npm run verify:gallery
```

新增候选时先在本地工作分支维护目录和图像，执行上述审查，移走可疑图后重跑。构建只需要 Node.js。更新参考快照时同步修改下载来源、固定摘要、覆盖断言和本记录。
