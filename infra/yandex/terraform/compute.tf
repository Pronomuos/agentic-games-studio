resource "yandex_compute_disk" "boot" {
  name     = "${var.vm_name}-boot"
  type     = "network-ssd"
  zone     = var.zone
  image_id = var.debian_image_id
  size     = var.boot_disk_gb
}

resource "yandex_compute_disk" "data" {
  count = var.use_secondary_data_disk ? 1 : 0
  name  = "${var.vm_name}-data"
  type  = "network-ssd"
  zone  = var.zone
  size  = var.data_disk_gb
}

resource "yandex_compute_instance" "games" {
  name                      = var.vm_name
  allow_stopping_for_update = true
  platform_id               = "standard-v3"
  zone                      = var.zone

  resources {
    cores  = var.cores
    memory = var.memory_gb
  }

  boot_disk {
    disk_id = yandex_compute_disk.boot.id
  }

  dynamic "secondary_disk" {
    for_each = var.use_secondary_data_disk ? [1] : []
    content {
      auto_delete = false
      disk_id     = yandex_compute_disk.data[0].id
    }
  }

  network_interface {
    subnet_id          = yandex_vpc_subnet.games.id
    nat                = true
    nat_ip_address     = var.reserve_static_ip ? yandex_vpc_address.games[0].external_ipv4_address[0].address : null
    security_group_ids = [yandex_vpc_security_group.games.id]
  }

  metadata = {
    user-data = templatefile("${path.module}/cloud-init.yaml", {
      ssh_public_key = var.ssh_public_key
    })
    ssh-keys  = "yauser:${var.ssh_public_key}"
  }
}
