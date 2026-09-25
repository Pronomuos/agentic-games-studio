resource "yandex_vpc_network" "games" {
  name        = "flumen-games-network"
  description = "Flumen Games only (separate folder)"
}

resource "yandex_vpc_subnet" "games" {
  name           = "flumen-games-subnet"
  zone           = var.zone
  v4_cidr_blocks = ["192.168.30.0/24"]
  network_id     = yandex_vpc_network.games.id
}
