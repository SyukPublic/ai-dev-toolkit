project('ringfwd', 'c', default_options: ['c_std=c11', 'warning_level=3'])

dpdk = dependency('libdpdk', version: ['>=25.11', '<26.11'])

executable('ringfwd',
  'src/main.c', 'src/app.c', 'src/rx/rx_ring.c', 'src/worker/worker.c',
  dependencies: dpdk)
