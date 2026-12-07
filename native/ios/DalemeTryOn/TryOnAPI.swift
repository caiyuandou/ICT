import Foundation

struct TryOnError: LocalizedError {
    let message: String
    var errorDescription: String? { message }

    init(_ message: String) { self.message = message }
}

struct Comparison: Decodable, Identifiable {
    struct Shade: Decodable, Identifiable {
        let id: String
        let label: String
        let status: String
        let garmentUrl: String?
        let resultUrl: String?
        let error: String?

        var pending: Bool { status == "queued" || status == "running" }
        var statusLabel: String {
            switch status {
            case "queued": return "排队中"
            case "running": return "生成中"
            case "succeeded": return "已生成"
            case "failed": return "生成失败"
            case "unknown": return "结果待核对"
            case "expired": return "图片已过期"
            case "cancelled": return "已取消"
            default: return "待处理"
            }
        }
    }

    let id: String
    let productName: String
    let personId: String
    let personUrl: String
    let personSource: String
    let colors: [Shade]
}

private final class NoRedirectSessionDelegate: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}

final class TryOnAPI {
    struct Person: Encodable {
        let kind = "person"
        let source: String
        let referenceId: String?
        let dataUrl: String?
        let consent: Bool?

        static func reference(_ id: String) -> Person {
            Person(source: "reference", referenceId: id, dataUrl: nil, consent: nil)
        }

        static func photo(_ image: String) -> Person {
            Person(source: "photo", referenceId: nil, dataUrl: image, consent: true)
        }
    }

    struct GarmentInput {
        let label: String
        let dataUrl: String
    }

    private struct AssetReceipt: Decodable { let id: String }
    private struct CollectionStatus: Decodable { let enabled: Bool }
    private struct ComparisonReply: Decodable { let comparison: Comparison }
    private struct ErrorReply: Decodable {
        let error: String?
        let gatewayMessage: String?

        enum CodingKeys: String, CodingKey {
            case error
            case gatewayMessage = "error_msg"
        }
    }
    private struct DeleteReply: Decodable { let deleted: Bool }
    private struct Garment: Encodable { let kind = "garment"; let dataUrl: String }
    private struct ShadeInput: Encodable { let label: String; let garmentId: String }
    private struct Submission: Encodable {
        let productName: String
        let personId: String
        let colors: [ShadeInput]
        let confirmed = true
    }

    private static let root = "/api/tryon-comparisons"
    private let origin: URL
    private let session: URLSession

    init(origin entered: String) throws {
        guard let parts = URLComponents(string: entered.trimmingCharacters(in: .whitespacesAndNewlines)),
              parts.scheme?.lowercased() == "https", let host = parts.host, !host.isEmpty,
              parts.user == nil, parts.password == nil, parts.query == nil, parts.fragment == nil,
              parts.path.isEmpty || parts.path == "/", let url = parts.url else {
            throw TryOnError("请填写试穿服务的 HTTPS 根地址。")
        }
        origin = url
        let config = URLSessionConfiguration.ephemeral
        config.timeoutIntervalForRequest = 35
        config.httpShouldSetCookies = true
        config.httpCookieAcceptPolicy = .always
        session = URLSession(configuration: config, delegate: NoRedirectSessionDelegate(), delegateQueue: nil)
    }

    deinit { session.invalidateAndCancel() }

    private func data(_ path: String, method: String = "GET", body: Data? = nil) async throws -> Data {
        guard path == Self.root || path.hasPrefix(Self.root + "/"),
              let url = URL(string: path, relativeTo: origin)?.absoluteURL,
              url.scheme == origin.scheme, url.host == origin.host, url.port == origin.port else {
            throw TryOnError("试穿图片地址无效。")
        }
        var request = URLRequest(url: url)
        request.httpMethod = method
        request.httpBody = body
        if body != nil { request.setValue("application/json", forHTTPHeaderField: "Content-Type") }
        let (bytes, response) = try await session.data(for: request)
        guard let http = response as? HTTPURLResponse else { throw TryOnError("试穿服务返回了无效响应。") }
        guard (200...299).contains(http.statusCode) else {
            let reply = try? JSONDecoder().decode(ErrorReply.self, from: bytes)
            if http.statusCode == 429 {
                if reply?.gatewayMessage?.localizedCaseInsensitiveContains("time:1 day") == true {
                    throw TryOnError("当前调试地址的今日额度已用完。地址恢复后可刷新状态或重新加载图片。")
                }
                throw TryOnError("试穿服务请求过于频繁。请稍后再试（429）。")
            }
            throw TryOnError(reply?.error ?? "试穿服务请求失败（\(http.statusCode)）。")
        }
        return bytes
    }

    private func get<T: Decodable>(_ path: String) async throws -> T {
        let bytes = try await data(path)
        return try JSONDecoder().decode(T.self, from: bytes)
    }

    private func post<T: Decodable, Body: Encodable>(_ path: String, body: Body) async throws -> T {
        let bytes = try await data(path, method: "POST", body: JSONEncoder().encode(body))
        return try JSONDecoder().decode(T.self, from: bytes)
    }

    func submit(product: String, person: Person, garments: [GarmentInput]) async throws -> Comparison {
        let status: CollectionStatus = try await get(Self.root)
        guard status.enabled else { throw TryOnError("服务端尚未启用私有双款色试穿。") }
        var staged: [String] = []
        do {
            let personAsset: AssetReceipt = try await post(Self.root + "/assets", body: person)
            staged.append(personAsset.id)
            var shades: [ShadeInput] = []
            for garment in garments {
                let asset: AssetReceipt = try await post(Self.root + "/assets", body: Garment(dataUrl: garment.dataUrl))
                staged.append(asset.id)
                shades.append(ShadeInput(label: garment.label, garmentId: asset.id))
            }
            let reply: ComparisonReply = try await post(Self.root, body: Submission(productName: product, personId: personAsset.id, colors: shades))
            return reply.comparison
        } catch {
            for id in staged { try? await deleteAsset(id) }
            throw error
        }
    }

    func comparison(_ id: String) async throws -> Comparison {
        let reply: ComparisonReply = try await get(Self.root + "/" + id)
        return reply.comparison
    }

    func retry(comparison: String, shade: String) async throws -> Comparison {
        let path = Self.root + "/" + comparison + "/colors/" + shade + "/retry"
        let reply: ComparisonReply = try await post(path, body: [String: String]())
        return reply.comparison
    }

    func deleteAsset(_ id: String) async throws {
        let response = try await data(Self.root + "/assets/" + id, method: "DELETE")
        let receipt = try JSONDecoder().decode(DeleteReply.self, from: response)
        guard receipt.deleted else { throw TryOnError("服务端未确认删除。") }
    }

    func image(_ path: String) async throws -> Data {
        guard path.hasPrefix(Self.root + "/assets/") else { throw TryOnError("图片地址无效。") }
        return try await data(path)
    }
}
