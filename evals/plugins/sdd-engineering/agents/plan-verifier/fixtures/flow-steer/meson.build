project('flowsteer', 'cpp', default_options: ['cpp_std=c++20', 'warning_level=2'])

dpdk = dependency('libdpdk', version: '>=25.11', include_type: 'system')

executable('flowsteer', 'src/main.cpp', 'src/intake.cpp', 'src/pool.cpp',
  dependencies: [dpdk, dependency('threads')])
