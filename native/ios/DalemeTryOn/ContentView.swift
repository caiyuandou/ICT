import SwiftUI
import UIKit

private struct ReferenceModel: Identifiable {
    let id: String
    let label: String

    var image: UIImage? {
        guard let url = Bundle.main.url(forResource: id, withExtension: "jpg", subdirectory: "Models") else { return nil }
        return UIImage(contentsOfFile: url.path)
    }

    static let all = ["female", "male"].flatMap { group in
        let title = group == "female" ? "女" : "男"
        return [("slim", "纤细"), ("standard", "中等"), ("athletic", "较宽"), ("curvy", "宽厚")].map { build, label in
            ReferenceModel(id: "\(group)-\(build)", label: "\(title) · \(label)")
        }
    }
}

private struct GarmentDraft: Identifiable {
    let id: Int
    var label: String
    var photo: LocalPhoto? = nil
}

private struct CropRequest: Identifiable {
    let id: Int
    let label: String
    let photo: LocalPhoto
}

struct ContentView: View {
    private enum PersonSource: String, CaseIterable { case reference = "参考模特", photo = "本人全身照" }

    private struct StatusQuery: Equatable {
        let version: UUID
        let isInForeground: Bool
    }

    @Environment(\.scenePhase) private var scenePhase
    @AppStorage("tryonOrigin") private var origin = ""
    @State private var source = PersonSource.reference
    @State private var modelID = "female-standard"
    @State private var personPhoto: LocalPhoto?
    @State private var photoConsent = false
    @State private var showCamera = false
    @State private var showARCamera = false
    @State private var showOutfitReview = false
    @State private var showOutfitChat = false
    @State private var showShoppingInsights = false
    @State private var cropRequest: CropRequest?
    @State private var product = ""
    @State private var garments = [GarmentDraft(id: 0, label: "黑色"), GarmentDraft(id: 1, label: "深棕色")]
    @State private var confirmed = false
    @State private var busy = false
    @State private var message = ""
    @State private var statusMessage: String?
    @State private var api: TryOnAPI?
    @State private var comparison: Comparison?
    @State private var showResults = false
    @State private var activeShade: String?
    @State private var pollVersion = UUID()
    @State private var confirmDelete = false

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    Button { showARCamera = true } label: {
                        Label("相机试穿 · 深棕外套", systemImage: "camera")
                    }
                    Button { showOutfitChat = true } label: {
                        Label("穿搭聊天", systemImage: "bubble.left.and.bubble.right")
                    }
                    Button { showOutfitReview = true } label: {
                        Label("买前点评", systemImage: "checklist")
                    }
                    Button { showShoppingInsights = true } label: {
                        Label("商品对比与评价", systemImage: "list.bullet.rectangle")
                    }
                }
                if !message.isEmpty { Section { Text(message).foregroundStyle(.secondary) } }
                if comparison != nil {
                    Section {
                        Button { showResults = true } label: {
                            Label("查看本次试穿结果", systemImage: "photo.on.rectangle")
                        }
                    }
                } else if !origin.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                    Section {
                        Button("恢复上次试穿") { Task { await restoreComparison() } }
                            .disabled(busy)
                    }
                }
                Section("人物底图") { personControls }
                    .disabled(busy)
                Section("同款两个颜色") {
                    TextField("商品名称", text: $product).onChange(of: product) { _ in confirmed = false }
                    HStack(alignment: .top, spacing: 12) {
                        garmentControls(0)
                        garmentControls(1)
                    }
                    Toggle("已核对两张图来自同一商品，且款色对应", isOn: $confirmed)
                    Button(busy ? "正在提交…" : "提交两色试穿") { Task { await submit() } }
                        .disabled(busy || !canSubmit)
                    if comparison != nil {
                        Text("提交下一组前，请先在结果页删除本次试穿。")
                            .font(.footnote).foregroundStyle(.secondary)
                    }
                }
                .disabled(busy)
                Section("试穿服务") {
                    TextField("HTTPS 服务地址", text: $origin)
                        .textContentType(.URL).keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled()
                    Text("连接已启用私有双款色试穿的后端后可实时生成。照片在确认提交前只在本机预览。")
                        .font(.footnote).foregroundStyle(.secondary)
                }
                .disabled(busy)
            }
            .navigationTitle("搭了么 · 两色试穿")
            .toolbar {
                if comparison != nil {
                    ToolbarItem(placement: .navigationBarTrailing) {
                        Button("查看结果") { showResults = true }
                    }
                }
            }
        }
        .sheet(isPresented: $showCamera) {
            CameraSheet { data in
                showCamera = false
                guard let data else { return }
                do { setPerson(try LocalPhoto(data: data)) }
                catch { message = error.localizedDescription }
            }
            .ignoresSafeArea()
        }
        .sheet(item: $cropRequest) { request in
            GarmentCropSheet(title: "裁剪 · \(request.label)", photo: request.photo) { photo in
                garments[request.id].photo = photo
                confirmed = false
            }
        }
        .sheet(isPresented: $showResults) { resultsSheet }
        .sheet(isPresented: $showOutfitReview) { OutfitReviewView() }
        .sheet(isPresented: $showOutfitChat) { OutfitChatView() }
        .sheet(isPresented: $showShoppingInsights) { ShoppingInsightsView() }
        .fullScreenCover(isPresented: $showARCamera) { ARCameraView() }
        .task { await restoreComparison(automatically: true) }
    }

    private var canSubmit: Bool {
        let labels = garments.map { $0.label.trimmingCharacters(in: .whitespacesAndNewlines) }
        let item = product.trimmingCharacters(in: .whitespacesAndNewlines)
        return comparison == nil && confirmed && !origin.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            && !item.isEmpty && item.utf16.count <= 100
            && garments.allSatisfy { $0.photo != nil }
            && labels.allSatisfy { !$0.isEmpty && $0.utf16.count <= 36 }
            && labels[0].caseInsensitiveCompare(labels[1]) != .orderedSame
            && (source == .reference || (personPhoto != nil && photoConsent))
    }

    @ViewBuilder private var personControls: some View {
        Picker("人物来源", selection: $source) {
            ForEach(PersonSource.allCases, id: \.self) { mode in Text(mode.rawValue).tag(mode) }
        }
        .pickerStyle(.segmented)
        .onChange(of: source) { _ in photoConsent = false }
        if source == .reference {
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 66), spacing: 6)], spacing: 8) {
                ForEach(ReferenceModel.all) { model in
                    Button {
                        modelID = model.id
                    } label: {
                        VStack(spacing: 4) {
                            LocalPreview(image: model.image, height: 102, placeholder: "person")
                            Text(model.label).font(.caption).lineLimit(1)
                        }
                        .padding(4)
                        .background(modelID == model.id ? Color.orange.opacity(0.16) : Color.clear,
                                    in: RoundedRectangle(cornerRadius: 8))
                    }
                    .buttonStyle(.plain)
                    .accessibilityAddTraits(modelID == model.id ? .isSelected : [])
                }
            }
            Text("对照肩、腰胯和腿身比例，选择接近自己的身形。").font(.footnote).foregroundStyle(.secondary)
        } else {
            if let personPhoto {
                LocalPreview(image: personPhoto.preview, height: 220, placeholder: "person")
                Button("移除照片", role: .destructive) {
                    self.personPhoto = nil
                    photoConsent = false
                }
            } else {
                Text("竖着拍正面全身，头和鞋都入镜，双臂稍离身体，保持肩、腰胯和腿部轮廓清楚。")
                    .font(.footnote).foregroundStyle(.secondary)
            }
            HStack {
                PhotoButton(title: "从相册选", onPhoto: setPerson, onError: { message = $0 })
                if UIImagePickerController.isSourceTypeAvailable(.camera) {
                    Button { showCamera = true } label: { Label("拍一张", systemImage: "camera") }
                }
            }
            .buttonStyle(.borderless)
            Toggle("同意上传全身照供阿里云 Aidge 处理。本站保存原图和结果 24 小时，可提前删除。", isOn: $photoConsent)
                .disabled(personPhoto == nil)
        }
    }

    private func setPerson(_ photo: LocalPhoto) {
        personPhoto = photo
        photoConsent = false
        message = ""
    }

    private func garmentControls(_ index: Int) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            TextField("款色名", text: $garments[index].label)
                .textFieldStyle(.roundedBorder)
                .onChange(of: garments[index].label) { _ in confirmed = false }
            LocalPreview(image: garments[index].photo?.preview, height: 126, placeholder: "tshirt")
            PhotoButton(title: "选商品图", onPhoto: { photo in
                garments[index].photo = photo
                confirmed = false
                message = ""
            }, onError: { message = $0 })
            if let photo = garments[index].photo {
                Button("裁剪外套") { cropRequest = CropRequest(id: index, label: garments[index].label, photo: photo) }
            }
        }
        .buttonStyle(.borderless)
        .frame(maxWidth: .infinity, alignment: .topLeading)
    }

    private var resultsSheet: some View {
        NavigationStack {
            ScrollView {
                if let comparison, let api { resultsContent(comparison, api: api) }
            }
            .navigationTitle("两色试穿结果")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("返回") { showResults = false }
                }
            }
            .confirmationDialog("删除这次试穿的照片和结果？", isPresented: $confirmDelete, titleVisibility: .visible) {
                Button("删除本次照片和结果", role: .destructive) { Task { await deleteCurrent() } }
                Button("取消", role: .cancel) { }
            }
        }
        .task(id: StatusQuery(version: pollVersion, isInForeground: scenePhase == .active)) {
            guard scenePhase == .active else { return }
            await poll()
        }
    }

    private func resultsContent(_ result: Comparison, api: TryOnAPI) -> some View {
        let selected = result.colors.first(where: { $0.id == activeShade })
            ?? result.colors.first(where: { $0.resultUrl != nil })
            ?? result.colors.first
        return VStack(alignment: .leading, spacing: 14) {
            Text(result.productName).font(.title3.bold())
            Text(result.personSource == "photo" ? "人物来源 · 本人全身照" : "人物来源 · 参考模特")
                .font(.footnote).foregroundStyle(.secondary)
            HStack(alignment: .top, spacing: 12) {
                ForEach(result.colors) { shade in
                    Button { activeShade = shade.id } label: {
                        VStack(alignment: .leading, spacing: 6) {
                            ServerPreview(api: api, path: shade.garmentUrl, height: 84)
                            Text(shade.label).bold()
                            Text(shade.statusLabel).font(.caption).foregroundStyle(.secondary)
                        }
                        .padding(8)
                        .background(selected?.id == shade.id ? Color.orange.opacity(0.16) : Color.clear,
                                    in: RoundedRectangle(cornerRadius: 8))
                    }
                    .buttonStyle(.plain)
                    .frame(maxWidth: .infinity)
                    .accessibilityAddTraits(selected?.id == shade.id ? .isSelected : [])
                }
            }
            if let shade = selected {
                Text("\(shade.label) · AI 试穿").font(.headline)
                if let path = shade.resultUrl {
                    ServerPreview(api: api, path: path, height: 365, canReload: true)
                } else if shade.pending {
                    ProgressView(shade.statusLabel)
                        .frame(maxWidth: .infinity, minHeight: 100)
                } else if shade.status == "succeeded" {
                    Text("试穿图暂时无法取得，请刷新试穿状态。").foregroundStyle(.secondary)
                } else {
                    Text(shade.statusLabel).foregroundStyle(.secondary)
                }
                if let error = shade.error { Text(error).font(.footnote).foregroundStyle(.secondary) }
                if shade.status == "failed" {
                    Button("只重试\(shade.label)") { Task { await retry(result.id, shade.id, api: api) } }
                        .disabled(busy)
                }
            }
            if let statusMessage { Text(statusMessage).font(.footnote).foregroundStyle(.secondary) }
            if !message.isEmpty { Text(message).font(.footnote).foregroundStyle(.secondary) }
            Button("刷新试穿状态") {
                statusMessage = nil
                pollVersion = UUID()
            }
            .disabled(busy)
            Button("删除照片和试穿结果", role: .destructive) { confirmDelete = true }.disabled(busy)
        }
        .padding()
    }

    @MainActor private func submit() async {
        guard canSubmit, !busy else { return }
        guard garments[0].photo?.jpeg != garments[1].photo?.jpeg else {
            message = "两色需要各自的商品图，请替换其中一张。"
            return
        }
        let person: TryOnAPI.Person
        if source == .photo, let photo = personPhoto { person = .photo(photo.dataUrl) }
        else { person = .reference(modelID) }
        let slots = garments.compactMap { garment in
            garment.photo.map { TryOnAPI.GarmentInput(label: garment.label.trimmingCharacters(in: .whitespacesAndNewlines), dataUrl: $0.dataUrl) }
        }
        busy = true
        defer { busy = false }
        message = ""
        do {
            let client = try TryOnAPI(origin: origin)
            let result = try await client.submit(product: product, person: person, garments: slots)
            openComparison(result, with: client)
        } catch { message = error.localizedDescription }
    }

    @MainActor private func restoreComparison(automatically: Bool = false) async {
        guard comparison == nil, !busy, !origin.isEmpty else { return }
        do {
            let client = try TryOnAPI(origin: origin)
            if automatically && !client.hasSavedSession { return }
            busy = true
            defer { busy = false }
            let saved = try await client.latestComparison()
            guard !Task.isCancelled else { return }
            if let saved {
                openComparison(saved, with: client)
                return
            }
            if !automatically {
                message = "这个地址没有可恢复的试穿。"
            }
        } catch {
            if !Task.isCancelled { message = error.localizedDescription }
        }
    }

    @MainActor private func openComparison(_ result: Comparison, with client: TryOnAPI) {
        api = client
        comparison = result
        activeShade = nil
        message = ""
        statusMessage = nil
        pollVersion = UUID()
        showResults = true
    }

    @MainActor private func poll() async {
        guard let api, let result = comparison else { return }
        let version = pollVersion
        let clock = ContinuousClock()
        let deadline = clock.now + .seconds(120)
        var interval = Duration.milliseconds(2_500)
        do {
            while !Task.isCancelled && comparison?.id == result.id && clock.now < deadline {
                let updated = try await api.comparison(result.id)
                guard !Task.isCancelled, comparison?.id == result.id, pollVersion == version else { return }
                comparison = updated
                statusMessage = nil
                if !updated.colors.contains(where: { $0.pending }) { return }
                let remaining = clock.now.duration(to: deadline)
                if remaining <= .zero { break }
                try await Task.sleep(for: min(interval, remaining))
                interval = min(interval + interval, .seconds(10))
            }
            if !Task.isCancelled, comparison?.id == result.id, pollVersion == version {
                statusMessage = "生成任务仍在继续。稍后可点「刷新试穿状态」查看结果。"
            }
        } catch {
            guard !Task.isCancelled, comparison?.id == result.id, pollVersion == version else { return }
            if (error as? TryOnError)?.httpStatus == 410 {
                showResults = false
                comparison = nil
                self.api = nil
                activeShade = nil
                statusMessage = nil
                message = "试穿照片已过期。"
            } else {
                statusMessage = error.localizedDescription
            }
        }
    }

    @MainActor private func retry(_ id: String, _ shade: String, api: TryOnAPI) async {
        guard !busy else { return }
        busy = true
        defer { busy = false }
        do {
            comparison = try await api.retry(comparison: id, shade: shade)
            pollVersion = UUID()
            message = ""
        }
        catch { message = error.localizedDescription }
    }

    @MainActor private func deleteCurrent() async {
        guard !busy, let api, let current = comparison else { return }
        busy = true
        defer { busy = false }
        do {
            try await api.deleteAsset(current.personId)
            showResults = false
            comparison = nil
            self.api = nil
            activeShade = nil
            personPhoto = nil
            photoConsent = false
            message = "已删除本次照片和结果。"
            pollVersion = UUID()
        } catch { message = error.localizedDescription }
    }
}

private struct LocalPreview: View {
    let image: UIImage?
    let height: CGFloat
    let placeholder: String

    var body: some View {
        Group {
            if let image { Image(uiImage: image).resizable().scaledToFit() }
            else { Image(systemName: placeholder).foregroundStyle(.secondary) }
        }
        .frame(maxWidth: .infinity)
        .frame(height: height)
        .background(Color.secondary.opacity(0.10), in: RoundedRectangle(cornerRadius: 8))
    }
}

private struct ServerPreview: View {
    let api: TryOnAPI
    let path: String?
    let height: CGFloat
    var canReload = false
    @State private var image: UIImage?
    @State private var loadError: String?
    @State private var reloadID = UUID()

    var body: some View {
        ZStack {
            if let loadError, canReload {
                VStack(spacing: 8) {
                    Text("图片加载失败").font(.headline)
                    Text(loadError).font(.footnote).foregroundStyle(.secondary)
                    Button("重新加载图片") { reloadID = UUID() }
                        .buttonStyle(.bordered)
                }
                .multilineTextAlignment(.center)
                .padding()
                .frame(maxWidth: .infinity, minHeight: 140)
            } else if path != nil, image == nil, loadError == nil {
                ProgressView(canReload ? "正在加载试穿图…" : "")
                    .frame(maxWidth: .infinity)
                    .frame(height: canReload ? 140 : height)
            } else {
                LocalPreview(image: image, height: height, placeholder: "photo")
            }
        }
        .task(id: Request(path: path, reloadID: reloadID)) {
            image = nil
            loadError = nil
            guard let path else { return }
            do {
                let bytes = try await api.image(path)
                guard !Task.isCancelled else { return }
                guard let decoded = UIImage(data: bytes) else {
                    throw TryOnError("没有收到可显示的图片。")
                }
                image = decoded
            } catch {
                if !Task.isCancelled { loadError = error.localizedDescription }
            }
        }
    }

    private struct Request: Equatable {
        let path: String?
        let reloadID: UUID
    }
}
