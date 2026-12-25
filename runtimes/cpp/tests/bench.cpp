// Frame time of the runtime through its C API: every instance advances 1/60 s and builds its draw list each frame.
//   openbone_bench [--seconds S] [--counts 1,100,1000] file.obone…
// scripts/bench-runtime.ts measures the TypeScript runtime in the same way and prints the same columns.
// SPDX-License-Identifier: MIT
#include <openbone.h>

#include <algorithm>
#include <chrono>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <string>
#include <vector>

using Clock = std::chrono::steady_clock;
static double msSince(Clock::time_point t) { return std::chrono::duration<double, std::milli>(Clock::now() - t).count(); }

int main(int argc, char** argv) {
  double seconds = 1;
  std::vector<int> counts{1, 100, 1000};
  std::vector<std::string> files;
  for (int i = 1; i < argc; i++) {
    if (!std::strcmp(argv[i], "--seconds") && i + 1 < argc) seconds = std::atof(argv[++i]);
    else if (!std::strcmp(argv[i], "--counts") && i + 1 < argc) {
      counts.clear();
      for (char* p = std::strtok(argv[++i], ","); p; p = std::strtok(nullptr, ",")) counts.push_back(std::atoi(p));
    } else files.push_back(argv[i]);
  }
  std::printf("file,instances,load_ms,median_ms,p95_ms,vertices\n");
  for (const auto& file : files) {
    const auto t0 = Clock::now();
    ob_document* doc = ob_document_load_file(file.c_str());
    const double load = msSince(t0);
    if (!doc) {
      std::fprintf(stderr, "%s: %s\n", file.c_str(), ob_last_error());
      return 1;
    }
    for (int n : counts) {
      std::vector<ob_instance*> list;
      for (int i = 0; i < n; i++) {
        ob_instance* inst = ob_instance_create(doc, OB_INSTANCE_SCRIPTS);
        if (!inst) {
          std::fprintf(stderr, "%s: %s\n", file.c_str(), ob_last_error());
          return 1;
        }
        ob_instance_use_state_machine(inst, nullptr);
        ob_instance_advance(inst, i * 0.013);  // out of step with each other
        list.push_back(inst);
      }
      long long vertices = 0;
      auto frame = [&] {
        vertices = 0;
        for (ob_instance* inst : list) {
          ob_instance_advance(inst, 1.0 / 60);
          const int items = ob_instance_update_draw_list(inst);
          for (int k = 0; k < items; k++) {
            ob_draw_item it;
            if (ob_instance_draw_item(inst, k, &it)) vertices += it.vertex_count;
          }
        }
      };
      const auto warm = Clock::now();
      do frame(); while (msSince(warm) < seconds * 300);
      std::vector<double> times;
      const auto start = Clock::now();
      do {
        const auto t = Clock::now();
        frame();
        times.push_back(msSince(t));
      } while (msSince(start) < seconds * 1000 || times.size() < 5);
      std::sort(times.begin(), times.end());
      const auto slash = file.find_last_of("/\\");
      std::printf("%s,%d,%.2f,%.4f,%.4f,%lld\n", file.substr(slash == std::string::npos ? 0 : slash + 1).c_str(), n, load,
                  times[times.size() / 2], times[times.size() * 95 / 100], vertices);
      std::fflush(stdout);
      for (ob_instance* inst : list) ob_instance_free(inst);
    }
    ob_document_free(doc);
  }
  return 0;
}
