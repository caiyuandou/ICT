import SwiftUI

struct OutfitReviewScene: Decodable, Identifiable {
    let id: String
    let label: String
}

struct OutfitReviewResult: Decodable {
    struct Variant: Decodable, Identifiable {
        let id: String
        let label: String
    }

    struct Outfit: Decodable {
        let condition: String?
        let recommendation: String
        let reason: String
        let pairing: String
    }

    struct Review: Decodable, Identifiable {
        let scene: String
        let label: String
        let options: [Outfit]
        var id: String { scene }
    }

    struct ImageNote: Decodable, Identifiable {
        let id: String
        let label: String
        let message: String
    }

    let product: String
    let summary: String
    let variants: [Variant]
    let reviews: [Review]
    let imageDetails: [ImageNote]
    let colorNotices: [ImageNote]
    let followUp: [String]
}

struct OutfitReviewAPI {
    struct Photo: Encodable {
        let merchantColor: String
        let dataUrl: String
    }

    struct Submission: Encodable {
        let product: String
        let photos: [Photo]
        let scene: String
        let confirmed = true
    }

    private struct SceneList: Decodable { let scenes: [OutfitReviewScene] }
    private struct Failure: Decodable { let error: String }
    private static let route = "/api/outfit-reviews"
    private let origin: URL

    init(_ value: String) throws {
        guard let parts = URLComponents(string: value.trimmingCharacters(in: .whitespacesAndNewlines)),
              let host = parts.host?.lowercased(), !host.isEmpty,
              parts.scheme?.lowercased() == "https" ||
                (parts.scheme?.lowercased() == "http" && ["localhost", "127.0.0.1"].contains(host)),
              parts.user == nil, parts.password == nil, parts.query == nil, parts.fragment == nil,
              parts.path.isEmpty || parts.path == "/",
              parts.port.map({ (1...65_535).contains($0) }) ?? true,
              let url = parts.url else {
            throw TryOnError("请填写买前点评服务的 HTTPS 根地址，或本机调试地址。")
        }
        origin = url
    }

    func scenes() async throws -> [OutfitReviewScene] {
        let response: SceneList = try await send(path: Self.route + "/scenes")
        return response.scenes
    }

    func review(_ submission: Submission) async throws -> OutfitReviewResult {
        try await send(path: Self.route, body: JSONEncoder().encode(submission))
    }

    func chat(_ submission: OutfitChatSubmission) async throws -> OutfitChatReply {
        try await send(path: "/api/outfit-chat", body: JSONEncoder().encode(submission))
    }

    func dayScenes() async throws -> [OutfitReviewScene] {
        let result: SceneList = try await send(path: "/api/outfit-chat/day-plan/scenes")
        return result.scenes
    }

    func dayPlan(_ submission: OutfitDaySubmission) async throws -> OutfitDayPlan {
        try await send(path: "/api/outfit-chat/day-plan", body: JSONEncoder().encode(submission))
    }

    func weatherCities() async throws -> [OutfitWeatherCity] {
        let result: OutfitWeatherCities = try await send(path: "/api/outfit-chat/weather-cities")
        return result.cities
    }

    func shopping(_ submission: ShoppingInsightsInput) async throws -> ShoppingInsightsResult {
        try await send(path: "/api/shopping-insights", body: JSONEncoder().encode(submission))
    }

    private func send<T: Decodable>(path: String, body: Data? = nil) async throws -> T {
        guard let url = URL(string: path, relativeTo: origin)?.absoluteURL else {
            throw TryOnError("买前点评地址无效。")
        }
        let config = URLSessionConfiguration.ephemeral
        config.timeoutIntervalForRequest = 300
        config.timeoutIntervalForResource = 310
        let session = URLSession(configuration: config, delegate: NoRedirectSessionDelegate(), delegateQueue: nil)
        defer { session.finishTasksAndInvalidate() }
        var request = URLRequest(url: url)
        if let body {
            request.httpMethod = "POST"
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = body
        }
        let (data, response) = try await session.data(for: request)
        guard (response as? HTTPURLResponse)?.statusCode == 200 else {
            throw TryOnError((try? JSONDecoder().decode(Failure.self, from: data).error) ?? "点评服务暂时不可用。")
        }
        guard data.count <= 1_048_576 else { throw TryOnError("点评响应过大。") }
        return try JSONDecoder().decode(T.self, from: data)
    }
}

struct OutfitReviewView: View {
    @Environment(\.dismiss) private var dismiss
    @AppStorage("outfitReviewOrigin") private var origin = "http://localhost:4179"
    @State private var product = ""
    @State private var photos: [LocalPhoto?] = [nil, nil]
    @State private var labels = ["", ""]
    @State private var confirmed = false
    @State private var scenes: [OutfitReviewScene] = []
    @State private var selectedScene = ""
    @State private var customScene = ""
    @State private var busy = false
    @State private var loadingScenes = false
    @State private var message = ""
    @State private var result: OutfitReviewResult?

    var body: some View {
        NavigationStack {
            Form {
                Section("点评服务") {
                    TextField("点评服务地址", text: $origin)
                        .textContentType(.URL).keyboardType(.URL)
                        .textInputAutocapitalization(.never).autocorrectionDisabled()
                    Button("连接并加载场景") { Task { await loadScenes() } }
                        .disabled(loadingScenes)
                }
                .disabled(busy)
                Section("选图和确认款色") {
                    TextField("商品名称", text: $product).onChange(of: product) { _ in confirmed = false }
                    HStack(alignment: .top, spacing: 12) {
                        photoSlot(0)
                        photoSlot(1)
                    }
                    if photos[1] != nil {
                        Button("移除第二张") {
                            photos[1] = nil
                            labels[1] = ""
                            confirmed = false
                        }
                    }
                    Toggle("已核对商家款色，两图属于同一商品", isOn: $confirmed)
                }
                .disabled(busy)
                Section("选场景") {
                    Picker("点评场景", selection: $selectedScene) {
                        ForEach(scenes) { entry in Text(entry.label).tag(entry.id) }
                        Text("自定义场景").tag("")
                    }
                    if selectedScene.isEmpty { TextField("输入你的场景", text: $customScene) }
                    Button("查看点评") { Task { await submit() } }
                    if busy { ProgressView("正在识图和生成点评…") }
                }
                .disabled(busy)
                if !message.isEmpty { Section { Text(message).foregroundStyle(.secondary) } }
                if let result { resultSections(result) }
            }
            .navigationTitle("买前点评")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("关闭") { dismiss() } } }
        }
        .task { await loadScenes() }
    }

    private func photoSlot(_ index: Int) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Group {
                if let photo = photos[index] {
                    Image(uiImage: photo.preview).resizable().scaledToFit()
                } else {
                    Image(systemName: "photo").foregroundStyle(.secondary)
                }
            }
            .frame(maxWidth: .infinity).frame(height: 108)
            .background(Color.secondary.opacity(0.08), in: RoundedRectangle(cornerRadius: 10))
            PhotoButton(title: index == 0 ? "选第一张" : "选第二张（可选）", onPhoto: { photo in
                photos[index] = photo
                confirmed = false
            }, onError: { message = $0 })
            .buttonStyle(.borderless)
            TextField("商家款色或色号", text: $labels[index])
                .onChange(of: labels[index]) { _ in confirmed = false }
        }
    }

    @ViewBuilder private func resultSections(_ result: OutfitReviewResult) -> some View {
        Section(result.product) {
            Text(result.variants.map(\.label).joined(separator: " · ")).font(.headline)
            Text(result.summary)
        }
        ForEach(result.reviews) { review in
            Section(review.label) {
                ForEach(review.options.indices, id: \.self) { index in
                    let option = review.options[index]
                    VStack(alignment: .leading, spacing: 8) {
                        Text([option.condition, option.recommendation].compactMap { $0 }.joined(separator: " · "))
                            .font(.headline)
                        Text(option.reason)
                        Text(option.pairing)
                    }
                }
            }
        }
        if !result.colorNotices.isEmpty {
            Section("图片色差提示") {
                ForEach(result.colorNotices) { Text($0.message).foregroundStyle(.orange) }
            }
        }
        if !result.imageDetails.isEmpty {
            Section {
                DisclosureGroup("图片详情") {
                    ForEach(result.imageDetails) { Text($0.label + " · " + $0.message) }
                }
            }
        }
        if !result.followUp.isEmpty {
            Section("可补充的信息") {
                ForEach(result.followUp.indices, id: \.self) { Text(result.followUp[$0]) }
            }
        }
    }

    @MainActor private func loadScenes() async {
        guard !loadingScenes && !busy else { return }
        loadingScenes = true
        defer { loadingScenes = false }
        let address = origin
        do {
            let catalog = try await OutfitReviewAPI(address).scenes()
            guard address == origin, !Task.isCancelled else { return }
            let wasEmpty = scenes.isEmpty
            scenes = catalog
            if wasEmpty || (!selectedScene.isEmpty && !catalog.contains(where: { $0.id == selectedScene })) {
                selectedScene = catalog.first?.id ?? ""
            }
            if !busy { message = "场景已加载。" }
        } catch {
            if !busy && !Task.isCancelled { message = "暂时无法加载场景。请核对地址，或输入自定义场景。" }
        }
    }

    @MainActor private func submit() async {
        guard !busy else { return }
        let clean = { (value: String) in value.trimmingCharacters(in: .whitespacesAndNewlines) }
        let name = clean(product)
        guard !name.isEmpty, let first = photos[0] else { message = "请填写商品名称并选第一张图。"; return }
        let firstLabel = clean(labels[0]), secondLabel = clean(labels[1])
        guard !firstLabel.isEmpty,
              photos[1] == nil || (!secondLabel.isEmpty && firstLabel.caseInsensitiveCompare(secondLabel) != .orderedSame)
        else { message = "请填写并核对对应的商家款色。"; return }
        guard confirmed else { message = "请确认商品图和款色。"; return }
        let scene = selectedScene.isEmpty ? clean(customScene) : selectedScene
        guard !scene.isEmpty else { message = "请选择或填写场景。"; return }
        var selected = [OutfitReviewAPI.Photo(merchantColor: firstLabel, dataUrl: first.dataUrl)]
        if let second = photos[1] { selected.append(.init(merchantColor: secondLabel, dataUrl: second.dataUrl)) }
        busy = true
        message = ""
        result = nil
        defer { busy = false }
        do {
            result = try await OutfitReviewAPI(origin).review(.init(product: name, photos: selected, scene: scene))
        } catch {
            message = error.localizedDescription
        }
    }
}
