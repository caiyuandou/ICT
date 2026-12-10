import SwiftUI

struct ShoppingInsightsInput: Encodable {
    let share: String
    let query: String
    let currentPrice: String
    let material: String
    let reviews: String
    let reviewScreenshot: String?
}

struct ShoppingInsightsResult: Decodable {
    struct Product: Decodable, Identifiable {
        let id: String
        let title: String
        let shop: String
        let url: URL
        let estimatedPrice: String?
        let priceDifference: String?
    }
    struct Candidates: Decodable {
        let products: [Product]
    }
    struct Topic: Decodable, Identifiable {
        let label: String
        let positive: Int
        let negative: Int
        let mixed: Int
        var id: String { label }
    }
    struct Sample: Decodable {
        let quote: String
    }
    struct Analysis: Decodable {
        let status: String
        let materialSummary: String?
        let sampleCount: Int?
        let topics: [Topic]?
        let samples: [Sample]?
    }
    let searchUrl: URL?
    let originalUrl: URL?
    let currentPrice: String?
    let merchantMaterial: String
    let candidates: Candidates
    let analysis: Analysis
}

struct ShoppingInsightsView: View {
    @Environment(\.dismiss) private var dismiss
    @AppStorage("outfitReviewOrigin") private var origin = "http://localhost:4179"
    @State private var share = ""
    @State private var query = ""
    @State private var price = ""
    @State private var material = ""
    @State private var reviews = ""
    @State private var photo: LocalPhoto?
    @State private var result: ShoppingInsightsResult?
    @State private var busy = false
    @State private var message = ""

    var body: some View {
        NavigationStack {
            Form {
                Section("淘宝商品") {
                    TextField("粘贴淘宝分享（可选）", text: $share, axis: .vertical)
                    TextField("相似款关键词，例如深棕翻领工装外套", text: $query)
                    TextField("当前商品标价（可选，元）", text: $price).keyboardType(.decimalPad)
                    TextField("粘贴商家面料成分或详情（可选）", text: $material, axis: .vertical)
                }
                .disabled(busy)
                Section("买家评价") {
                    TextField("粘贴评价，每条一行", text: $reviews, axis: .vertical).lineLimit(2...6)
                    PhotoButton(title: "选择评价截图", onPhoto: { photo = $0 }, onError: { message = $0 })
                    if let photo {
                        HStack {
                            Image(uiImage: photo.preview).resizable().scaledToFit().frame(height: 85)
                            Button("移除评价截图") { self.photo = nil }
                        }
                    }
                }
                .disabled(busy)
                Section("点评服务") {
                    TextField("点评服务地址", text: $origin)
                        .textContentType(.URL).keyboardType(.URL)
                        .textInputAutocapitalization(.never).autocorrectionDisabled()
                    Button("生成买前对比") { Task { await submit() } }
                }
                .disabled(busy)
                if busy { ProgressView("正在整理相似款和评价…") }
                if !message.isEmpty { Text(message).foregroundStyle(.secondary) }
                if let result { resultSections(result) }
            }
            .navigationTitle("商品对比与评价")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("关闭") { dismiss() } } }
        }
    }

    @ViewBuilder private func resultSections(_ result: ShoppingInsightsResult) -> some View {
        Section("对比结果") {
            if let original = result.originalUrl, original.scheme == "https" { Link("打开原分享", destination: original) }
            if let search = result.searchUrl, search.scheme == "https" { Link("去淘宝搜相似款", destination: search) }
            if let price = result.currentPrice { Text("当前标价（你填写的） ¥" + price) }
            if result.candidates.products.isEmpty, result.searchUrl != nil {
                Text("可以打开淘宝搜索结果查看实时商品与价格。").foregroundStyle(.secondary)
            }
            if !result.candidates.products.isEmpty {
                Text("淘宝联盟候选 · 价格为预估到手价").font(.subheadline)
                ForEach(result.candidates.products) { product in
                    if product.url.scheme == "https" {
                        Link(product.title + (product.estimatedPrice.map { " · ¥" + $0 } ?? ""), destination: product.url)
                    }
                    if !product.shop.isEmpty { Text(product.shop).foregroundStyle(.secondary) }
                    if let difference = product.priceDifference {
                        Text("预估价减当前标价：¥" + difference).foregroundStyle(.secondary)
                    }
                }
            }
        }
        if !result.merchantMaterial.isEmpty {
            Section("商家面料资料（你提供的）") {
                Text(result.merchantMaterial)
                if let summary = result.analysis.materialSummary, !summary.isEmpty { Text(summary) }
            }
        }
        if result.analysis.status == "available" {
            Section("评价总结") {
                let count = result.analysis.sampleCount ?? 0
                Text(count > 0 ? "基于 \(count) 条可识别评价" : "本次没有识别到可总结的买家评价。")
                ForEach(result.analysis.topics ?? []) { topic in
                    Text("\(topic.label)：正面 \(topic.positive)，负面 \(topic.negative)，有分歧 \(topic.mixed)")
                }
                let samples = result.analysis.samples ?? []
                ForEach(samples.indices, id: \.self) { index in Text("评价片段 · " + samples[index].quote) }
            }
        } else if result.analysis.status == "unavailable" {
            Section { Text("评价或面料分析暂时不可用，原资料仍可用来重试。") }
        }
    }

    @MainActor private func submit() async {
        guard !busy else { return }
        busy = true
        message = ""
        defer { busy = false }
        do {
            let submission = ShoppingInsightsInput(share: share, query: query, currentPrice: price,
                material: material, reviews: reviews, reviewScreenshot: photo?.dataUrl)
            result = try await OutfitReviewAPI(origin).shopping(submission)
        } catch {
            message = error.localizedDescription
        }
    }
}
