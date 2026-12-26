project('flowgate', 'cpp', default_options: ['cpp_std=c++20', 'warning_level=2'])

dpdk = dependency('libdpdk', version: ['>=25.11', '<25.12'], include_type: 'system')

executable('flowgate',
  'src/main.cpp', 'src/rx.cpp', 'src/worker.cpp', 'src/vlan.cpp', 'src/session_log.cpp',
  dependencies: [dpdk, dependency('threads')])
