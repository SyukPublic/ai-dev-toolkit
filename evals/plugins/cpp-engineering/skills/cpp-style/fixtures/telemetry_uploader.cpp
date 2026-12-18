#include <chrono>
#include <condition_variable>
#include <functional>
#include <mutex>
#include <ranges>
#include <span>
#include <stop_token>
#include <string>
#include <string_view>
#include <thread>
#include <utility>
#include <vector>

namespace telemetry {

struct Sample {
  std::string metric;
  double value = 0.0;
};

// From the vendor SDK (vendor/codec.h). Moving a Compressor allocates a new
// codec context, and throws std::bad_alloc when that fails.
class Compressor {
 public:
  Compressor();
  Compressor(Compressor&& other);
  Compressor& operator=(Compressor&& other);
  ~Compressor();

  [[nodiscard]] std::string Compress(std::string_view text) const;

 private:
  void* context_ = nullptr;
};

class Batch {
 public:
  Batch() = default;
  Batch(const Batch&) = delete;
  Batch& operator=(const Batch&) = delete;
  Batch(Batch&& other) noexcept
      : compressor_(std::move(other.compressor_)),
        samples_(std::move(other.samples_)) {}
  Batch& operator=(Batch&& other) noexcept {
    compressor_ = std::move(other.compressor_);
    samples_ = std::move(other.samples_);
    return *this;
  }
  ~Batch() = default;

  void Add(Sample sample) { samples_.push_back(std::move(sample)); }
  [[nodiscard]] std::span<const Sample> samples() const { return samples_; }

 private:
  Compressor compressor_;
  std::vector<Sample> samples_;
};

// Hands over the samples collected since the last call.
Batch TakeBatch();

std::string JoinTags(std::span<const Sample> samples) {
  std::string result;
  for (std::string_view tag :
       samples | std::views::transform([](const Sample& sample) {
         return sample.metric + "=" + std::to_string(sample.value);
       })) {
    if (!result.empty()) {
      result += ',';
    }
    result += tag;
  }
  return result;
}

double TotalOfNextBatch() {
  double total = 0.0;
  for (const Sample& sample : TakeBatch().samples()) {
    total += sample.value;
  }
  return total;
}

class Uploader {
 public:
  // `upload` sends one line to the collector. It throws std::runtime_error
  // when the collector cannot be reached.
  explicit Uploader(std::function<void(const std::string&)> upload)
      : worker_([upload = std::move(upload)](const std::stop_token& stop) {
          std::mutex mutex;
          std::condition_variable_any wake;
          while (!stop.stop_requested()) {
            upload(JoinTags(TakeBatch().samples()));
            std::unique_lock lock(mutex);
            wake.wait_for(lock, stop, std::chrono::seconds{10},
                          [] { return false; });
          }
        }) {}

 private:
  std::jthread worker_;
};

}  // namespace telemetry
