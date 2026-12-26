project('flowmirror', 'cpp', default_options: ['cpp_std=c++20', 'warning_level=2'])

dpdk = dependency('libdpdk', version: ['>=25.11', '<25.12'], include_type: 'system')

executable('flowmirror',
  'src/main.cpp', 'src/options.cpp', 'src/forward.cpp', 'src/mirror.cpp', 'src/counters_file.cpp',
  dependencies: [dpdk, dependency('threads')])
