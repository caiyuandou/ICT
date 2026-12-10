import SwiftUI

struct OutfitChatItem: Codable, Identifiable {
    let slot: String
    let label: String
    let item: String
    let tip: String
    let fixed: Bool
    var id: String { slot }
}

struct OutfitWeatherCity: Decodable, Identifiable {
    let id: String
    let name: String
}

struct OutfitWeatherCities: Decodable {
    let cities: [OutfitWeatherCity]
}

struct OutfitChatSubmission: Encodable {
    struct Photo: Encodable {
        let slot: String
        let title: String
        let merchantColor: String
        let dataUrl: String
    }
    let message: String
    let history: [String]
    let card: [OutfitChatItem]
    let target: String?
    let photo: Photo?
    let weatherCity: String?
}

struct OutfitChatReply: Decodable {
    let reply: String
    let card: [OutfitChatItem]
    let changed: [String]
    let weatherNote: String?
}

struct OutfitDaySubmission: Encodable {
    let scenes: [String]
    let anchor: String
    let card: [OutfitChatItem]
}

struct OutfitDayPlan: Codable {
    struct Stage: Codable, Identifiable {
        struct Change: Codable, Identifiable {
            let slot: String
            let label: String
            let from: String
            let to: String
            var id: String { slot }
        }
        let period: String
        let scene: String
        let label: String
        let note: String
        let carry: String
        let card: [OutfitChatItem]
        let changes: [Change]
        let conflicts: [String]
        var id: String { period }
    }
    let locked: [OutfitChatItem]
    let totalChanges: Int
    let usesCurrentCard: Bool
    let stages: [Stage]
}

struct OutfitChatView: View {
    private struct Turn: Codable, Identifiable {
        var id = UUID()
        let user: String
        let assistant: String
        let hadPhoto: Bool
    }
    private struct Snapshot: Codable {
        var turns: [Turn] = []
        var card: [OutfitChatItem] = []
        var changed: [String] = []
        var weatherNote: String? = nil
        var dayPlan: OutfitDayPlan? = nil

        static func folder() throws -> URL {
            try FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask,
                appropriateFor: nil, create: true).appendingPathComponent("OutfitChat", isDirectory: true)
        }

        static func load() throws -> Self {
            let file = try folder().appendingPathComponent("active.json")
            guard FileManager.default.fileExists(atPath: file.path) else { return Self() }
            return try JSONDecoder().decode(Self.self, from: Data(contentsOf: file))
        }

        func save() throws {
            var folder = try Self.folder()
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            var attributes = URLResourceValues()
            attributes.isExcludedFromBackup = true
            try folder.setResourceValues(attributes)
            try JSONEncoder().encode(self).write(to: folder.appendingPathComponent("active.json"),
                options: [.atomic, .completeFileProtection])
        }

        static func remove() throws {
            let file = try folder().appendingPathComponent("active.json")
            if FileManager.default.fileExists(atPath: file.path) { try FileManager.default.removeItem(at: file) }
        }
    }
    private static let slots = [
        ("outerwear", "外套"), ("top", "上衣"), ("bottom", "下装"),
        ("shoes", "鞋"), ("bag", "包"), ("accessories", "饰品")
    ]

    @Environment(\.dismiss) private var dismiss
    @AppStorage("outfitReviewOrigin") private var origin = "http://localhost:4179"
    @AppStorage("outfitWeatherCity") private var weatherCity = ""
    @AppStorage("outfitWeatherCityName") private var weatherCityName = ""
    @State private var chat = Snapshot()
    @State private var photoPreviews: [UUID: LocalPhoto] = [:]
    @State private var didRestore = false
    @State private var sendTask: Task<Void, Never>?
    @State private var selected: OutfitChatItem?
    @State private var photo: LocalPhoto?
    @State private var photoTitle = ""
    @State private var merchantColor = ""
    @State private var photoSlot = "outerwear"
    @State private var text = ""
    @State private var busy = false
    @State private var error = ""
    @State private var showAddress = false
    @State private var showNewChat = false
    @State private var showWeather = false
    @State private var showDayPlan = false
    @State private var dayScenes: [OutfitReviewScene] = []
    @State private var daySelections = ["client-casual", "rain", "date"]
    @State private var anchor = ""
    @State private var dayError = ""
    @State private var dayBusy = false
    @State private var cities: [OutfitWeatherCity] = []
    @State private var cityLoadFailed = false
    @FocusState private var writing: Bool

    var body: some View {
        NavigationStack {
            ScrollViewReader { proxy in
                ScrollView {
                    LazyVStack(alignment: .leading, spacing: 12) {
                        bubble("穿搭助手", "告诉我场合和喜欢的风格，也可以发一张商品图来配整套。")
                        ForEach(chat.turns) { turn in
                            bubble("你", turn.user, photo: photoPreviews[turn.id], hadPhoto: turn.hadPhoto)
                            bubble("穿搭助手", turn.assistant)
                        }
                        if !chat.card.isEmpty {
                            Text("整套搭配").font(.title3.bold()).id("outfit")
                            if let note = chat.weatherNote, !note.isEmpty {
                                Text(note).font(.subheadline).foregroundStyle(.secondary)
                            }
                            if let updatedParts {
                                Text("本次更新 · " + updatedParts).font(.subheadline.weight(.semibold))
                            }
                            LazyVGrid(columns: [GridItem(.adaptive(minimum: 150), spacing: 8)], alignment: .leading, spacing: 8) {
                                ForEach(chat.card) { slotCard($0) }
                            }
                        }
                        Button(action: openDayPlan) { Label("安排一天的搭配", systemImage: "calendar") }
                            .buttonStyle(.bordered).disabled(busy)
                        if let plan = chat.dayPlan { dayResult(plan).id("day-plan") }
                    }
                    .padding()
                }
                .onChange(of: chat.turns.count) { _ in
                    if !chat.card.isEmpty {
                        withAnimation { proxy.scrollTo("outfit", anchor: .top) }
                    }
                }
                .onChange(of: showDayPlan) { opened in
                    if !opened, chat.dayPlan != nil { withAnimation { proxy.scrollTo("day-plan", anchor: .top) } }
                }
            }
            .background(Color(uiColor: .systemGroupedBackground))
            .safeAreaInset(edge: .bottom) { composer }
            .navigationTitle("穿搭聊天")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("关闭") { dismiss() } }
                ToolbarItem(placement: .primaryAction) {
                    Menu("更多") {
                        Button("服务地址") { showAddress = true }
                        Button("新聊天") { showNewChat = true }
                    }
                    .disabled(busy)
                }
            }
            .alert("穿搭服务地址", isPresented: $showAddress) {
                TextField("HTTPS 根地址或本机地址", text: $origin).autocorrectionDisabled()
                Button("确定") {}
            }
            .alert("开始新聊天？", isPresented: $showNewChat) {
                Button("取消", role: .cancel) {}
                Button("开始", role: .destructive) { resetChat() }
            } message: {
                Text("当前设备上的聊天和搭配会被清空。")
            }
            .sheet(isPresented: $showWeather) { weatherPicker }
            .sheet(isPresented: $showDayPlan) { dayPicker }
        }
        .onAppear(perform: restoreChat)
        .onDisappear { sendTask?.cancel() }
    }

    private var updatedParts: String? {
        let names = chat.card.filter { chat.changed.contains($0.slot) }.map(\.label)
        return !names.isEmpty && names.count < chat.card.count ? names.joined(separator: "、") : nil
    }

    private func bubble(_ speaker: String, _ text: String, photo: LocalPhoto? = nil, hadPhoto: Bool = false) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(speaker).font(.caption.bold()).foregroundStyle(.secondary)
            if let photo {
                Image(uiImage: photo.preview).resizable().scaledToFit().frame(height: 96)
            } else if hadPhoto {
                Label("本轮已发商品图", systemImage: "photo").font(.caption).foregroundStyle(.secondary)
            }
            Text(text)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(12)
        .background(Color(uiColor: .secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 12))
    }

    private func slotCard(_ item: OutfitChatItem) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(item.label + (item.fixed ? " · 已保留" : "")).font(.caption.bold()).foregroundStyle(.secondary)
            Text(item.item).font(.headline)
            Text(item.tip).font(.subheadline)
            Button("换" + item.label) {
                clearPhoto()
                selected = item
                writing = true
            }
            .disabled(busy)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(12)
        .background(Color(uiColor: .secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 12))
    }

    private func openDayPlan() {
        writing = false
        let pictured = photo != nil && photoSlot == "outerwear" && !photoTitle.isEmpty
            ? [photoTitle, merchantColor].filter { !$0.isEmpty }.joined(separator: " · ") : ""
        anchor = !pictured.isEmpty ? pictured : chat.dayPlan?.locked.first(where: { $0.slot == "outerwear" })?.item
            ?? chat.card.first(where: { $0.slot == "outerwear" })?.item ?? ""
        if let plan = chat.dayPlan, plan.stages.count == daySelections.count { daySelections = plan.stages.map(\.scene) }
        dayError = ""
        showDayPlan = true
    }

    private var dayPicker: some View {
        NavigationStack {
            Form {
                Section("全天保留的外套") { TextField("名称和款色", text: $anchor) }
                Section("当天行程") {
                    ForEach(0..<3) { index in
                        Picker(["上午", "下午", "晚上"][index], selection: $daySelections[index]) {
                            ForEach(dayScenes) { scene in Text(scene.label).tag(scene.id) }
                        }
                    }
                }
                if dayBusy { ProgressView("正在安排…") }
                if !dayError.isEmpty { Text(dayError).foregroundStyle(.red) }
            }
            .navigationTitle("安排一天的搭配")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("取消") { showDayPlan = false } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("生成") { Task { await submitDayPlan() } }
                        .disabled(dayBusy || dayScenes.isEmpty || anchor.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                }
            }
            .task {
                do { dayScenes = try await OutfitReviewAPI(origin).dayScenes() }
                catch { if !Task.isCancelled { dayError = "暂时无法加载行程，请核对穿搭服务地址。" } }
            }
        }
    }

    @MainActor private func submitDayPlan() async {
        guard !dayBusy else { return }
        dayBusy = true
        dayError = ""
        defer { dayBusy = false }
        do {
            chat.dayPlan = try await OutfitReviewAPI(origin).dayPlan(.init(scenes: daySelections, anchor: anchor, card: chat.card))
            do { try chat.save() } catch { self.error = "一天的搭配只保留在当前页面。" }
            showDayPlan = false
        } catch { dayError = error.localizedDescription }
    }

    private func dayResult(_ plan: OutfitDayPlan) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("一天的搭配").font(.title3.bold())
            Text("全天换 \(plan.totalChanges) 件 · " + (plan.usesCurrentCard ? "从当前搭配出发" : "从上午搭配出发"))
                .font(.subheadline.weight(.semibold)).foregroundStyle(Color.accentColor)
            ForEach(plan.locked) { item in
                Label(item.item, systemImage: "lock.fill").font(.subheadline)
            }
            ForEach(plan.stages) { stage in
                VStack(alignment: .leading, spacing: 8) {
                    Text(stage.period + " · " + stage.label).font(.headline)
                    if stage.changes.isEmpty {
                        Text(stage.period == "上午" && !plan.usesCurrentCard ? "当天起始搭配" : "这段沿用，不用换").font(.subheadline)
                    }
                    ForEach(stage.changes) { change in
                        Label(change.label + " · " + change.from + " → " + change.to, systemImage: "arrow.triangle.swap")
                            .font(.subheadline.weight(.semibold)).foregroundStyle(Color.accentColor)
                    }
                    ForEach(stage.conflicts, id: \.self) { Text($0).font(.footnote.bold()).foregroundStyle(.red) }
                    if !stage.carry.isEmpty { Text(stage.carry).font(.footnote) }
                    Text(stage.note).font(.footnote).foregroundStyle(.secondary)
                    DisclosureGroup("查看本段全身搭配") {
                        VStack(alignment: .leading, spacing: 5) {
                            ForEach(stage.card) { item in
                                Text(item.label + " · " + item.item).font(.subheadline)
                            }
                        }.frame(maxWidth: .infinity, alignment: .leading).padding(.top, 5)
                    }.font(.subheadline)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(12)
                .background(Color(uiColor: .secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 12))
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private var composer: some View {
        VStack(alignment: .leading, spacing: 8) {
            if let photo {
                HStack(alignment: .top) {
                    Image(uiImage: photo.preview).resizable().scaledToFit().frame(width: 64, height: 76)
                    VStack(alignment: .leading, spacing: 5) {
                        TextField("商品名称（可选）", text: $photoTitle)
                        TextField("商家款色或色号（可选）", text: $merchantColor)
                        Picker("商品图部位", selection: $photoSlot) {
                            ForEach(Self.slots.indices, id: \.self) { index in
                                Text(Self.slots[index].1).tag(Self.slots[index].0)
                            }
                        }
                    }
                    Button("移除") { clearPhoto() }
                }
            }
            if let selected {
                Button("只换" + selected.label + " · 取消") { self.selected = nil }
            }
            Button(weatherCityName.isEmpty ? "参考今天的天气" : "天气 · " + weatherCityName + " · 今天") {
                showWeather = true
            }
            .font(.subheadline)
            TextField(selected.map { "想把" + $0.label + "换成什么样？" } ?? "说说你想怎么穿", text: $text, axis: .vertical)
                .lineLimit(1...3).focused($writing)
            HStack {
                PhotoButton(title: "发商品图", onPhoto: { input in
                    clearPhoto()
                    photo = input
                    selected = nil
                }, onError: { error = $0 })
                Spacer()
                Button("发送") { sendTask = Task { await submit() } }.buttonStyle(.borderedProminent)
            }
            if busy { ProgressView("正在搭配…") }
            if !error.isEmpty { Text(error).font(.footnote).foregroundStyle(.red) }
        }
        .padding(12)
        .background(.regularMaterial)
        .disabled(busy)
    }

    private var weatherPicker: some View {
        NavigationStack {
            List {
                Button("不参考当天预报") { setWeather(id: "", name: "") }
                ForEach(cities) { city in
                    Button(city.name) { setWeather(id: city.id, name: city.name) }
                }
                if cities.isEmpty {
                    if cityLoadFailed { Text("暂时无法加载城市。").foregroundStyle(.secondary) }
                    else { ProgressView("正在加载可选城市…") }
                }
            }
            .navigationTitle("参考当日天气")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("取消") { showWeather = false } } }
            .task {
                cityLoadFailed = false
                do { cities = try await OutfitReviewAPI(origin).weatherCities() }
                catch {
                    if !Task.isCancelled { cityLoadFailed = true }
                }
            }
        }
    }

    private func setWeather(id: String, name: String) {
        weatherCity = id
        weatherCityName = name
        showWeather = false
    }

    private func clearPhoto() {
        photo = nil
        photoTitle = ""
        merchantColor = ""
    }

    private func restoreChat() {
        guard !didRestore else { return }
        didRestore = true
        do { chat = try Snapshot.load() }
        catch { error = "上一次聊天无法恢复，可从「更多」开始新聊天。" }
    }

    private func resetChat() {
        do { try Snapshot.remove() }
        catch {
            error = "暂时无法清空聊天，请重试。"
            return
        }
        chat = Snapshot()
        photoPreviews = [:]
        text = ""
        clearPhoto()
        selected = nil
        error = ""
    }

    @MainActor private func submit() async {
        guard !busy else { return }
        let draft = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !draft.isEmpty || photo != nil || selected != nil else {
            error = "写一句搭配需求，或发商品图。"
            return
        }
        let message = draft.isEmpty ? (photo == nil ? "按当前场合换一个同部位搭配" : "保留这件商品，配一套全身穿搭") : draft
        let preview = photo
        let image = preview.map { OutfitChatSubmission.Photo(slot: photoSlot, title: photoTitle, merchantColor: merchantColor, dataUrl: $0.dataUrl) }
        let input = OutfitChatSubmission(message: message, history: chat.turns.suffix(6).map(\.user),
            card: chat.card, target: selected?.slot, photo: image, weatherCity: weatherCity.isEmpty ? nil : weatherCity)
        writing = false
        error = ""
        busy = true
        defer { busy = false }
        do {
            let result = try await OutfitReviewAPI(origin).chat(input)
            guard !Task.isCancelled else { return }
            let turn = Turn(user: message, assistant: result.reply, hadPhoto: preview != nil)
            photoPreviews[turn.id] = preview
            chat.turns.append(turn)
            chat.card = result.card
            chat.changed = result.changed
            chat.weatherNote = result.weatherNote
            do { try chat.save() }
            catch { self.error = "本轮只保留在当前页面，本机保存失败。" }
            text = ""
            clearPhoto()
            selected = nil
        } catch {
            if !Task.isCancelled { self.error = error.localizedDescription }
        }
    }
}
